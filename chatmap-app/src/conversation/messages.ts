import type {Bot, BotMessage, Order, Question} from './types';

export function textMessage(text: string): BotMessage {
    return {kind: 'text', text};
}

export function questionMessage(question: Question): BotMessage {
    return {
        kind: 'question',
        question_id: question.id,
        prompt: question.prompt,
        options: question.kind === 'single_choice' ? [...question.options] : [],
    };
}

export function recoveryMessage(bot: Bot): BotMessage {
    return {
        kind: 'recovery',
        text: bot.max_attempts.notify_message,
        options: [bot.max_attempts.to_cancel, bot.max_attempts.to_restart],
    };
}

export function greeting(bot: Bot): BotMessage[] {
    return [textMessage(bot.start), textMessage(bot.location.prompt)];
}

export function recordAnswerOrder(
    pointId: string,
    question: Question,
    answer: string,
    optionNumber: number | null,
): Order {
    return {type: 'record_answer', point_id: pointId, question_id: question.id, answer, option_number: optionNumber};
}
