export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 10;

export const FIXED_STEPS = [
    {bot_step: "start", icon: "chat-square-text", answers: false},
    {bot_step: "location", icon: "pin-map", answers: true},
    {bot_step: "media", icon: "camera", answers: true},
];

export const END_STEP = {bot_step: "end", icon: "chat-square-text", answers: false};

// Not a message the bot sends: the exact text the user must send to start it.
export const KEYWORD_STEP = {bot_step: "keyword", icon: "hash", answers: false};

export const QUESTION_ICON = "list-ul";
export const FREE_TEXT_ICON = "chat-square-dots";

// Where the bot talks to mappers, in the order the API reads them
export const WHATSAPP = "whatsapp";
export const APP = "app";
export const CHANNELS = [WHATSAPP, APP];

// The problem of turning the bot on without WhatsApp nor a question to ask in the app
export const NO_QUESTIONS = "no-questions";

// The kinds the owner can add any number of, asked in order while mapping.
export const QUESTION_STEPS = ["single_choice", "free_text"];

export function isQuestion(botStep) {
    return QUESTION_STEPS.includes(botStep);
}

const REQUIRED_STEPS = ["keyword", "start", "location", "media", "end"];
const STEPS_NEEDING_AN_ERROR = ["location", "media"];

function filled(text) {
    return Boolean((text || "").trim());
}

export function emptyMessage(botStep) {
    return {
        id: null,
        bot_step: botStep,
        position: null,
        prompt: "",
        error_message: STEPS_NEEDING_AN_ERROR.includes(botStep) ? "" : null,
        options: [],
    };
}

export function emptyQuestion(position, botStep = "single_choice") {
    return {
        id: null,
        bot_step: botStep,
        position,
        prompt: "",
        error_message: "",
        options: botStep === "single_choice" ? ["", ""] : [],
    };
}

export function emptyMaxAttemptsMessages() {
    return {id: null, max_attempts_quantity: 3, notify_message: "", to_restart: "", to_cancel: ""};
}

export function messageOf(messages, botStep) {
    return messages.find((message) => message.bot_step === botStep);
}

export function questionsOf(messages) {
    return messages.filter((message) => isQuestion(message.bot_step));
}

export function problemsIn(messages, botActive, channels) {
    const onWhatsapp = channels.includes(WHATSAPP);
    const problems = new Set();
    const questions = questionsOf(messages);

    questions.forEach((question, index) => {
        const key = question.id || `new-question-${index}`;
        // Only WhatsApp can get a wrong answer; the app offers nothing else to pick
        if (!filled(question.prompt) || (onWhatsapp && !filled(question.error_message))) {
            problems.add(key);
            return;
        }
        if (question.bot_step === "single_choice") {
            const options = (question.options || []).filter(filled);
            if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) problems.add(key);
        }
    });

    if (!botActive) return problems;

    if (!onWhatsapp) {
        if (questions.length === 0) problems.add(NO_QUESTIONS);
        return problems;
    }

    REQUIRED_STEPS.forEach((botStep) => {
        const message = messageOf(messages, botStep);
        if (!message || !filled(message.prompt)) problems.add(botStep);
    });

    STEPS_NEEDING_AN_ERROR.forEach((botStep) => {
        const message = messageOf(messages, botStep);
        if (message && !filled(message.error_message)) problems.add(botStep);
    });

    return problems;
}

export function maxAttemptsHasProblems(maxAttempts, botActive, channels) {
    if (!botActive || !channels.includes(WHATSAPP)) return false;
    return !filled(maxAttempts.notify_message)
        || !filled(maxAttempts.to_restart)
        || !filled(maxAttempts.to_cancel)
        || !(Number(maxAttempts.max_attempts_quantity) >= 1);
}

export function messagesFromSetup(setup) {
    const stored = setup?.messages || [];
    // The keyword is a field of the setup, not a message: it is read from setup.keyword always
    const keyword = {...emptyMessage("keyword"), prompt: (setup?.keyword || "").trim()};
    const fixed = [keyword, ...FIXED_STEPS, END_STEP].map(({bot_step}) => {
        if (bot_step === "keyword") return keyword;
        return stored.find((message) => message.bot_step === bot_step) || emptyMessage(bot_step);
    });
    const questions = questionsOf(stored)
        .slice()
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

    return [...fixed, ...questions];
}

export function maxAttemptsFromSetup(setup) {
    return setup?.max_attempts_messages
        ? {...emptyMaxAttemptsMessages(), ...setup.max_attempts_messages}
        : emptyMaxAttemptsMessages();
}

// Before the setup arrives, the page shows what a linked map without channels has: only WhatsApp
export function channelsFromSetup(setup) {
    return setup?.channels || [WHATSAPP];
}

export function withChannel(channels, channel, on) {
    return CHANNELS.filter((candidate) => (candidate === channel ? on : channels.includes(candidate)));
}

// An unlinked map can't change its channels, and the last channel left can't be taken away
export function channelLocked(channels, channel, isLive) {
    return !isLive || (channels.length === 1 && channels.includes(channel));
}

export function messagesFromTemplate(setup) {
    return messagesFromSetup(setup).map((message) => ({...message, id: null}));
}

export function maxAttemptsFromTemplate(setup) {
    return {...maxAttemptsFromSetup(setup), id: null};
}

export function messagesToSave(messages) {
    let questionPosition = 0;

    return messages
        // The keyword is saved through the keyword field, not as a message
        .filter((message) => message.bot_step !== "keyword")
        .filter((message) => filled(message.prompt)
            || filled(message.error_message)
            || (message.options || []).some(filled))
        .map((message) => ({
            ...message,
            position: isQuestion(message.bot_step) ? questionPosition++ : null,
        }));
}
