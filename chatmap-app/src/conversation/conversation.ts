import {greeting, questionMessage, recordAnswerOrder, recoveryMessage, textMessage} from './messages';
import {indexOfOptionNumber, optionIndexOfNumber} from './option';
import type {
    Action,
    Bot,
    BotMessage,
    Bubble,
    Conversation,
    ConversationInput,
    Order,
    Question,
    StepResult,
} from './types';

type TextInput = Extract<ConversationInput, {type: 'text'}>;
type OptionTap = Extract<ConversationInput, {type: 'choose_option'}>;

const CANCEL = 0;
const RESTART = 1;
const OPTIONS_OF_THE_RECOVERY = 2;

export function startConversation(): Conversation {
    return {bot: null, step: 'idle', mistakes: 0, answered_question_ids: [], point_id: null};
}

function result(
    conversation: Conversation,
    bubble: Bubble,
    botSays: BotMessage[] = [],
    orders: Order[] = [],
    recoveryChoice: number | null = null,
): StepResult {
    return {conversation, bot_says: botSays, orders, bubble, recovery_choice: recoveryChoice};
}

function ignored(conversation: Conversation): StepResult {
    return result(conversation, 'none');
}

function pointOf(conversation: Conversation): string {
    if (conversation.point_id === null) {
        throw new Error(`The conversation at ${conversation.step} has no point`);
    }

    return conversation.point_id;
}

function pendingQuestion(bot: Bot, conversation: Conversation): Question | null {
    return bot.survey_questions.find((question) => !conversation.answered_question_ids.includes(question.id)) ?? null;
}

function isBlankText(input: ConversationInput): boolean {
    return input.type === 'text' && input.text.trim() === '';
}

function bubbleOfAMistake(input: ConversationInput): Bubble {
    return input.type === 'text' ? 'plain' : 'not_saved';
}

function conversationWaitingForTheLocation(bot: Bot, mistakes: number): Conversation {
    return {bot, step: 'waiting_location', mistakes, answered_question_ids: [], point_id: null};
}

function finishOrderOf(conversation: Conversation): Order[] {
    return conversation.point_id === null ? [] : [{type: 'finish_point', point_id: conversation.point_id}];
}

function messagesAfterAMistake(conversation: Conversation, bot: Bot): BotMessage[] {
    switch (conversation.step) {
        case 'waiting_location':
            return [textMessage(bot.location.error_message), textMessage(bot.location.prompt)];
        case 'waiting_media':
            return [textMessage(bot.media.error_message), textMessage(bot.media.prompt)];
        case 'waiting_answer': {
            const question = pendingQuestion(bot, conversation);

            return question === null ? [] : [textMessage(question.error_message), questionMessage(question)];
        }
        case 'idle':
        case 'waiting_recovery':
            return [];
    }
}

function offerRecovery(conversation: Conversation, bot: Bot, bubble: Bubble): StepResult {
    return result({...conversation, step: 'waiting_recovery'}, bubble, [recoveryMessage(bot)]);
}

function mistake(conversation: Conversation, bot: Bot, input: ConversationInput): StepResult {
    const bubble = bubbleOfAMistake(input);

    if (conversation.mistakes >= bot.max_attempts.max_attempts_quantity) {
        return offerRecovery(conversation, bot, bubble);
    }

    return result(
        {...conversation, mistakes: conversation.mistakes + 1},
        bubble,
        messagesAfterAMistake(conversation, bot),
    );
}

function goOn(conversation: Conversation, bot: Bot, bubble: Bubble, orders: Order[]): StepResult {
    const next = pendingQuestion(bot, conversation);

    if (next !== null) {
        return result({...conversation, step: 'waiting_answer', mistakes: 0}, bubble, [questionMessage(next)], orders);
    }

    return result(startConversation(), bubble, [textMessage(bot.end)], [...orders, ...finishOrderOf(conversation)]);
}

function recordAnswer(
    conversation: Conversation,
    bot: Bot,
    question: Question,
    answer: string,
    optionNumber: number | null,
): StepResult {
    const answered = {
        ...conversation,
        answered_question_ids: [...conversation.answered_question_ids, question.id],
    };

    return goOn(answered, bot, 'plain', [recordAnswerOrder(pointOf(conversation), question, answer, optionNumber)]);
}

function answerWithText(conversation: Conversation, bot: Bot, question: Question, input: TextInput): StepResult {
    if (question.kind === 'free_text') {
        return recordAnswer(conversation, bot, question, input.text, null);
    }

    const index = optionIndexOfNumber(input.text, question.options.length);

    return index === null
        ? mistake(conversation, bot, input)
        : recordAnswer(conversation, bot, question, question.options[index], index + 1);
}

function answerWithTap(conversation: Conversation, bot: Bot, question: Question, tap: OptionTap): StepResult {
    const index =
        question.kind === 'single_choice' && tap.question_id === question.id
            ? indexOfOptionNumber(tap.option_number, question.options.length)
            : null;

    return index === null
        ? ignored(conversation)
        : recordAnswer(conversation, bot, question, question.options[index], index + 1);
}

function cancel(conversation: Conversation, bubble: Bubble): StepResult {
    const orders: Order[] =
        conversation.point_id === null
            ? []
            : [{type: 'cancel_answers', point_id: conversation.point_id}, ...finishOrderOf(conversation)];

    return result(startConversation(), bubble, [], orders, CANCEL + 1);
}

function restart(conversation: Conversation, currentBot: Bot | null, bubble: Bubble): StepResult {
    if (currentBot === null) {
        return result(startConversation(), bubble, [], finishOrderOf(conversation), RESTART + 1);
    }

    return result(
        conversationWaitingForTheLocation(currentBot, 0),
        bubble,
        greeting(currentBot),
        finishOrderOf(conversation),
        RESTART + 1,
    );
}

function chooseRecovery(
    conversation: Conversation,
    currentBot: Bot | null,
    choice: number,
    bubble: Bubble,
): StepResult {
    return choice === CANCEL ? cancel(conversation, bubble) : restart(conversation, currentBot, bubble);
}

function fromIdle(bot: Bot, input: ConversationInput): StepResult {
    if (input.type === 'text') {
        return result(conversationWaitingForTheLocation(bot, 0), 'plain', greeting(bot));
    }

    if (input.type === 'location' || input.type === 'media') {
        return result(conversationWaitingForTheLocation(bot, 1), 'not_saved', greeting(bot));
    }

    return ignored(startConversation());
}

function atTheLocation(conversation: Conversation, bot: Bot, input: ConversationInput): StepResult {
    if (input.type === 'location') {
        return result(
            {...conversation, step: 'waiting_media', mistakes: 0, point_id: input.point_id},
            'plain',
            [textMessage(bot.media.prompt)],
            [{type: 'create_point', point_id: input.point_id}],
        );
    }

    return input.type === 'text' || input.type === 'media'
        ? mistake(conversation, bot, input)
        : ignored(conversation);
}

function atTheMedia(conversation: Conversation, bot: Bot, input: ConversationInput): StepResult {
    if (input.type === 'media') {
        return goOn(conversation, bot, 'plain', [{type: 'attach_media', point_id: pointOf(conversation)}]);
    }

    if (input.type === 'skip_media') {
        return goOn(conversation, bot, 'none', []);
    }

    return input.type === 'text' || input.type === 'location'
        ? mistake(conversation, bot, input)
        : ignored(conversation);
}

function atTheAnswer(conversation: Conversation, bot: Bot, input: ConversationInput): StepResult {
    const question = pendingQuestion(bot, conversation);

    if (question === null) {
        return goOn(conversation, bot, 'none', []);
    }

    if (input.type === 'text') {
        return answerWithText(conversation, bot, question, input);
    }

    if (input.type === 'choose_option') {
        return answerWithTap(conversation, bot, question, input);
    }

    return input.type === 'location' || input.type === 'media'
        ? mistake(conversation, bot, input)
        : ignored(conversation);
}

function atTheRecovery(
    conversation: Conversation,
    bot: Bot,
    currentBot: Bot | null,
    input: ConversationInput,
): StepResult {
    if (input.type === 'text') {
        const choice = optionIndexOfNumber(input.text, OPTIONS_OF_THE_RECOVERY);

        return choice === null
            ? offerRecovery(conversation, bot, 'plain')
            : chooseRecovery(conversation, currentBot, choice, 'plain');
    }

    if (input.type === 'choose_recovery_option') {
        const choice = indexOfOptionNumber(input.option_number, OPTIONS_OF_THE_RECOVERY);

        return choice === null ? ignored(conversation) : chooseRecovery(conversation, currentBot, choice, 'plain');
    }

    return input.type === 'location' || input.type === 'media'
        ? offerRecovery(conversation, bot, 'not_saved')
        : ignored(conversation);
}

function stepWithBot(
    conversation: Conversation,
    bot: Bot,
    currentBot: Bot | null,
    input: ConversationInput,
): StepResult {
    switch (conversation.step) {
        case 'idle':
            return fromIdle(bot, input);
        case 'waiting_location':
            return atTheLocation(conversation, bot, input);
        case 'waiting_media':
            return atTheMedia(conversation, bot, input);
        case 'waiting_answer':
            return atTheAnswer(conversation, bot, input);
        case 'waiting_recovery':
            return atTheRecovery(conversation, bot, currentBot, input);
    }
}

function stepWithoutBot(conversation: Conversation, input: ConversationInput): StepResult {
    if (conversation.step === 'idle' && input.type === 'location') {
        return result(
            {...conversation, step: 'waiting_media', point_id: input.point_id},
            'plain',
            [],
            [{type: 'create_point', point_id: input.point_id}],
        );
    }

    if (conversation.step === 'waiting_media' && input.type === 'media') {
        const point_id = pointOf(conversation);

        return result(
            startConversation(),
            'plain',
            [],
            [
                {type: 'attach_media', point_id},
                {type: 'finish_point', point_id},
            ],
        );
    }

    if (conversation.step === 'waiting_media' && input.type === 'skip_media') {
        return result(startConversation(), 'none', [], finishOrderOf(conversation));
    }

    return ignored(conversation);
}

export function step(conversation: Conversation, input: ConversationInput, currentBot: Bot | null): StepResult {
    if (isBlankText(input)) {
        return ignored(conversation);
    }

    const bot = conversation.step === 'idle' ? currentBot : conversation.bot;

    return bot === null ? stepWithoutBot(conversation, input) : stepWithBot(conversation, bot, currentBot, input);
}

export function allowed(conversation: Conversation, currentBot: Bot | null): Action[] {
    const bot = conversation.step === 'idle' ? currentBot : conversation.bot;

    if (bot === null) {
        return conversation.step === 'waiting_media' ? ['media', 'skip_media'] : ['location'];
    }

    const actions: Action[] = ['text', 'location', 'media'];

    if (conversation.step === 'waiting_media') {
        actions.push('skip_media');
    }

    if (conversation.step === 'waiting_recovery') {
        actions.push('options');
    }

    if (conversation.step === 'waiting_answer' && pendingQuestion(bot, conversation)?.kind === 'single_choice') {
        actions.push('options');
    }

    return actions;
}
