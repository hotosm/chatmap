import type {AppBot, AppBotQuestion} from '@/lib/api';

export type Step = 'idle' | 'waiting_location' | 'waiting_media' | 'waiting_answer' | 'waiting_recovery';

export type ConversationState = {
    bot: AppBot | null;
    step: Step;
    mistakes: number;
    questionIndex: number;
    hasPoint: boolean;
};

export type MediaKind = 'photo' | 'video' | 'audio';

export type ConversationInput =
    | {type: 'text'; text: string}
    | {type: 'location'}
    | {type: 'media'; media: MediaKind}
    | {type: 'choose_option'; question_id: string; option_number: number}
    | {type: 'choose_recovery_option'; option_number: number}
    | {type: 'skip_media'}
    | {type: 'survey_closed'}
    | {type: 'point_rejected'};

export type BotMessage =
    | {kind: 'text'; text: string}
    | {kind: 'question'; question_id: string; prompt: string; options: string[]}
    | {kind: 'recovery'; text: string; options: string[]};

export type Order =
    | {type: 'create_point'}
    | {type: 'attach_media'}
    | {type: 'record_answer'; question_id: string; answer: string; option_number: number | null}
    | {type: 'finish_point'};

export type Bubble = 'plain' | 'not_saved' | 'none';

export type Action = 'text' | 'location' | 'media' | 'skip_media' | 'options';

export type StepResult = {
    state: ConversationState;
    botSays: BotMessage[];
    orders: Order[];
    bubble: Bubble;
};

export const INITIAL_CONVERSATION: ConversationState = {
    bot: null,
    step: 'idle',
    mistakes: 0,
    questionIndex: 0,
    hasPoint: false,
};

const CANCEL_OPTION = 1;
const RESTART_OPTION = 2;

function ignored(state: ConversationState): StepResult {
    return {state, botSays: [], orders: [], bubble: 'none'};
}

function bubbleOf(input: ConversationInput): Bubble {
    if (input.type === 'location' || input.type === 'media') return 'not_saved';
    if (input.type === 'text') return 'plain';
    return 'none';
}

function isBlankText(input: ConversationInput): boolean {
    return input.type === 'text' && input.text.trim() === '';
}

function typedNumber(text: string): number | null {
    const trimmed = text.trim();
    return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

function greeting(bot: AppBot): BotMessage[] {
    return [
        {kind: 'text', text: bot.start},
        {kind: 'text', text: bot.location.prompt},
    ];
}

function questionMessage(question: AppBotQuestion): BotMessage {
    return {kind: 'question', question_id: question.id, prompt: question.prompt, options: question.options};
}

function recoveryMessage(bot: AppBot): BotMessage {
    return {
        kind: 'recovery',
        text: bot.max_attempts.notify_message,
        options: [bot.max_attempts.to_cancel, bot.max_attempts.to_restart],
    };
}

function currentQuestion(state: ConversationState): AppBotQuestion | null {
    return state.bot?.survey_questions[state.questionIndex] ?? null;
}

function stepRequest(state: ConversationState, bot: AppBot): {error: string; request: BotMessage} {
    if (state.step === 'waiting_location') {
        return {error: bot.location.error_message, request: {kind: 'text', text: bot.location.prompt}};
    }

    if (state.step === 'waiting_media') {
        return {error: bot.media.error_message, request: {kind: 'text', text: bot.media.prompt}};
    }

    const question = currentQuestion(state);
    if (!question) {
        throw new Error(`The conversation waits for question ${state.questionIndex}, which the bot does not have`);
    }
    return {error: question.error_message, request: questionMessage(question)};
}

function mistake(state: ConversationState, bot: AppBot, bubble: Bubble): StepResult {
    if (state.mistakes >= bot.max_attempts.max_attempts_quantity) {
        return {
            state: {...state, step: 'waiting_recovery'},
            botSays: [recoveryMessage(bot)],
            orders: [],
            bubble,
        };
    }

    const {error, request} = stepRequest(state, bot);
    return {
        state: {...state, mistakes: state.mistakes + 1},
        botSays: [{kind: 'text', text: error}, request],
        orders: [],
        bubble,
    };
}

function finishedTurn(): ConversationState {
    return INITIAL_CONVERSATION;
}

function startTurn(bot: AppBot, mistakes: number): ConversationState {
    return {bot, step: 'waiting_location', mistakes, questionIndex: 0, hasPoint: false};
}

function askFromQuestion(state: ConversationState, bot: AppBot, questionIndex: number, orders: Order[]): StepResult {
    const question = bot.survey_questions[questionIndex];

    if (question) {
        return {
            state: {...state, step: 'waiting_answer', mistakes: 0, questionIndex},
            botSays: [questionMessage(question)],
            orders,
            bubble: 'plain',
        };
    }

    return {
        state: finishedTurn(),
        botSays: [{kind: 'text', text: bot.end}],
        orders: [...orders, {type: 'finish_point'}],
        bubble: 'plain',
    };
}

function answer(state: ConversationState, bot: AppBot, question: AppBotQuestion, text: string, optionNumber: number | null) {
    const recorded: Order = {type: 'record_answer', question_id: question.id, answer: text, option_number: optionNumber};
    return askFromQuestion(state, bot, state.questionIndex + 1, [recorded]);
}

function chosenOption(question: AppBotQuestion, optionNumber: number | null): string | null {
    if (question.kind !== 'single_choice' || optionNumber === null) return null;
    return question.options[optionNumber - 1] ?? null;
}

function stepWithoutBot(state: ConversationState, input: ConversationInput): StepResult {
    if (state.step === 'idle') {
        if (input.type !== 'location') return ignored(state);
        return {
            state: {...INITIAL_CONVERSATION, step: 'waiting_media', hasPoint: true},
            botSays: [],
            orders: [{type: 'create_point'}],
            bubble: 'plain',
        };
    }

    if (input.type === 'media') {
        return {
            state: finishedTurn(),
            botSays: [],
            orders: [{type: 'attach_media'}, {type: 'finish_point'}],
            bubble: 'plain',
        };
    }

    if (input.type === 'skip_media') {
        return {state: finishedTurn(), botSays: [], orders: [{type: 'finish_point'}], bubble: 'none'};
    }

    return ignored(state);
}

function stepIdleWithBot(state: ConversationState, input: ConversationInput, bot: AppBot): StepResult {
    if (input.type === 'text') {
        return {state: startTurn(bot, 0), botSays: greeting(bot), orders: [], bubble: 'plain'};
    }

    if (input.type === 'location' || input.type === 'media') {
        return {state: startTurn(bot, 1), botSays: greeting(bot), orders: [], bubble: 'not_saved'};
    }

    return ignored(state);
}

function stepRecovery(state: ConversationState, input: ConversationInput, bot: AppBot): StepResult {
    const option =
        input.type === 'text' ? typedNumber(input.text) : input.type === 'choose_recovery_option' ? input.option_number : null;
    const pointOrders: Order[] = state.hasPoint ? [{type: 'finish_point'}] : [];
    const bubble = input.type === 'choose_recovery_option' ? 'none' : bubbleOf(input);

    if (option === CANCEL_OPTION) {
        return {state: finishedTurn(), botSays: [], orders: pointOrders, bubble};
    }

    if (option === RESTART_OPTION) {
        return {state: startTurn(bot, 0), botSays: greeting(bot), orders: pointOrders, bubble};
    }

    if (input.type === 'choose_recovery_option' || input.type === 'skip_media' || input.type === 'choose_option') {
        return ignored(state);
    }

    return {state, botSays: [recoveryMessage(bot)], orders: [], bubble: bubbleOf(input)};
}

function stepAnswer(state: ConversationState, input: ConversationInput, bot: AppBot): StepResult {
    const question = currentQuestion(state);
    if (!question) {
        throw new Error(`The conversation waits for question ${state.questionIndex}, which the bot does not have`);
    }

    if (input.type === 'choose_option') {
        const option = input.question_id === question.id ? chosenOption(question, input.option_number) : null;
        return option === null ? ignored(state) : answer(state, bot, question, option, input.option_number);
    }

    if (input.type === 'text') {
        if (question.kind === 'free_text') {
            return answer(state, bot, question, input.text, null);
        }

        const optionNumber = typedNumber(input.text);
        const option = chosenOption(question, optionNumber);
        return option === null ? mistake(state, bot, 'plain') : answer(state, bot, question, option, optionNumber);
    }

    if (input.type === 'location' || input.type === 'media') {
        return mistake(state, bot, 'not_saved');
    }

    return ignored(state);
}

function stepInTurn(state: ConversationState, input: ConversationInput, bot: AppBot): StepResult {
    switch (state.step) {
        case 'waiting_location':
            if (input.type === 'location') {
                return {
                    state: {...state, step: 'waiting_media', mistakes: 0, hasPoint: true},
                    botSays: [{kind: 'text', text: bot.media.prompt}],
                    orders: [{type: 'create_point'}],
                    bubble: 'plain',
                };
            }
            return input.type === 'text' || input.type === 'media' ? mistake(state, bot, bubbleOf(input)) : ignored(state);

        case 'waiting_media':
            if (input.type === 'media') {
                return askFromQuestion(state, bot, 0, [{type: 'attach_media'}]);
            }
            if (input.type === 'skip_media') {
                return {...askFromQuestion(state, bot, 0, []), bubble: 'none'};
            }
            return input.type === 'text' || input.type === 'location' ? mistake(state, bot, bubbleOf(input)) : ignored(state);

        case 'waiting_answer':
            return stepAnswer(state, input, bot);

        case 'waiting_recovery':
            return stepRecovery(state, input, bot);

        case 'idle':
            return stepIdleWithBot(state, input, bot);
    }
}

export function stepConversation(
    state: ConversationState,
    input: ConversationInput,
    currentBot: AppBot | null,
): StepResult {
    if (isBlankText(input)) {
        return ignored(state);
    }

    if (input.type === 'point_rejected') {
        if (state.step === 'idle' || !state.hasPoint) return ignored(state);
        return {state: finishedTurn(), botSays: [], orders: [], bubble: 'none'};
    }

    if (input.type === 'survey_closed') {
        if (state.step === 'idle' || !state.hasPoint || state.bot === null) return ignored(state);
        return {state: finishedTurn(), botSays: [], orders: [{type: 'finish_point'}], bubble: 'none'};
    }

    if (state.step === 'idle') {
        return currentBot === null ? stepWithoutBot(state, input) : stepIdleWithBot(state, input, currentBot);
    }

    return state.bot === null ? stepWithoutBot(state, input) : stepInTurn(state, input, state.bot);
}

export function allowedActions(state: ConversationState, currentBot: AppBot | null): Action[] {
    if (state.step === 'idle') {
        return currentBot === null ? ['location'] : ['text', 'location', 'media'];
    }

    if (state.bot === null) {
        return ['media', 'skip_media'];
    }

    switch (state.step) {
        case 'waiting_location':
            return ['text', 'location', 'media'];
        case 'waiting_media':
            return ['text', 'location', 'media', 'skip_media'];
        case 'waiting_answer':
            return currentQuestion(state)?.kind === 'single_choice'
                ? ['text', 'location', 'media', 'options']
                : ['text', 'location', 'media'];
        case 'waiting_recovery':
            return ['text', 'location', 'media', 'options'];
    }
}
