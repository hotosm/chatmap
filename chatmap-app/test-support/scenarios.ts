import {existsSync, readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';

const SCENARIOS_ROOT = path.resolve(__dirname, '../../conversation-scenarios');

const STEP_NAMES = ['idle', 'waiting_location', 'waiting_media', 'waiting_answer', 'waiting_recovery'] as const;
const MEDIA_KINDS = ['photo', 'video', 'audio'] as const;
const MESSAGE_KINDS = ['text', 'question', 'recovery'] as const;
const QUESTION_KINDS = ['single_choice', 'free_text'] as const;
const BUBBLES = ['plain', 'not_saved', 'none'] as const;
const ACTIONS = ['text', 'location', 'media', 'skip_media', 'options'] as const;

const SHARED_INPUT_TYPES = ['text', 'location', 'media'] as const;
const APP_ONLY_INPUT_TYPES = [
    'text',
    'location',
    'media',
    'choose_option',
    'choose_recovery_option',
    'skip_media',
] as const;

const SHARED_ORDER_TYPES = ['record_answer', 'cancel_answers'] as const;
const APP_ONLY_ORDER_TYPES = [
    'record_answer',
    'cancel_answers',
    'create_point',
    'attach_media',
    'finish_point',
] as const;

export type StepName = (typeof STEP_NAMES)[number];
export type MediaKind = (typeof MEDIA_KINDS)[number];
export type Bubble = (typeof BUBBLES)[number];
export type Action = (typeof ACTIONS)[number];
type InputType = (typeof APP_ONLY_INPUT_TYPES)[number];
type OrderType = (typeof APP_ONLY_ORDER_TYPES)[number];

export type SurveyQuestion = {
    id: string;
    kind: (typeof QUESTION_KINDS)[number];
    prompt: string;
    error_message: string;
    options: string[];
};

export type BotConfiguration = {
    start: string;
    location: {prompt: string; error_message: string};
    media: {prompt: string; error_message: string};
    end: string;
    max_attempts: {max_attempts_quantity: number; notify_message: string; to_restart: string; to_cancel: string};
    survey_questions: SurveyQuestion[];
};

export type ScenarioInput =
    | {type: 'text'; text: string}
    | {type: 'location'}
    | {type: 'media'; media: MediaKind}
    | {type: 'choose_option'; question_id: string; option_number: number}
    | {type: 'choose_recovery_option'; option_number: number}
    | {type: 'skip_media'};

export type BotMessage =
    | {kind: 'text'; text: string}
    | {kind: 'question'; question_id: string; prompt: string; options: string[]}
    | {kind: 'recovery'; text: string; options: string[]};

export type Order =
    | {type: 'record_answer'; question_id: string; answer: string; option_number: number | null}
    | {type: 'cancel_answers'}
    | {type: 'create_point'}
    | {type: 'attach_media'}
    | {type: 'finish_point'};

export type ScenarioStep = {
    before?: {bot_changes_to: string};
    input: ScenarioInput;
    bot_says: BotMessage[];
    orders: Order[];
    bubble?: Bubble;
    then: {step: StepName; mistakes: number; allows?: Action[]};
};

export type ScenarioGroup = 'shared' | 'app-only';

export type Scenario = {
    file: string;
    group: ScenarioGroup;
    name: string;
    bot: string | null;
    steps: ScenarioStep[];
};

type Raw = Record<string, unknown>;

function fail(file: string, where: string, expected: string): never {
    throw new Error(`${path.basename(file)}: ${where} should be ${expected}`);
}

function expectRecord(value: unknown, where: string, file: string): Raw {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail(file, where, 'an object');
    }

    return value as Raw;
}

function expectArray(value: unknown, where: string, file: string): unknown[] {
    return Array.isArray(value) ? value : fail(file, where, 'a list');
}

function expectString(value: unknown, where: string, file: string): string {
    return typeof value === 'string' ? value : fail(file, where, 'a text');
}

function expectStrings(value: unknown, where: string, file: string): string[] {
    return expectArray(value, where, file).map((item, index) => expectString(item, `${where}[${index}]`, file));
}

function expectWholeNumber(value: unknown, where: string, file: string): number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
        ? value
        : fail(file, where, 'a whole number from 0');
}

function expectOneOf<T extends string>(value: unknown, allowed: readonly T[], where: string, file: string): T {
    return allowed.includes(value as T) ? (value as T) : fail(file, where, `one of ${allowed.join(', ')}`);
}

function leaveOutOfSharedScenarios(present: boolean, where: string, file: string, group: ScenarioGroup): void {
    if (present && group === 'shared') {
        fail(file, where, 'left out of a shared scenario, which has only what both sides have');
    }
}

function parseTextAndError(value: unknown, where: string, file: string) {
    const record = expectRecord(value, where, file);

    return {
        prompt: expectString(record.prompt, `${where}.prompt`, file),
        error_message: expectString(record.error_message, `${where}.error_message`, file),
    };
}

function parseSurveyQuestion(value: unknown, where: string, file: string): SurveyQuestion {
    const record = expectRecord(value, where, file);

    return {
        id: expectString(record.id, `${where}.id`, file),
        kind: expectOneOf(record.kind, QUESTION_KINDS, `${where}.kind`, file),
        prompt: expectString(record.prompt, `${where}.prompt`, file),
        error_message: expectString(record.error_message, `${where}.error_message`, file),
        options: expectStrings(record.options, `${where}.options`, file),
    };
}

function parseBot(value: unknown, file: string): BotConfiguration {
    const record = expectRecord(value, 'the bot', file);
    const maxAttempts = expectRecord(record.max_attempts, 'max_attempts', file);

    return {
        start: expectString(record.start, 'start', file),
        location: parseTextAndError(record.location, 'location', file),
        media: parseTextAndError(record.media, 'media', file),
        end: expectString(record.end, 'end', file),
        max_attempts: {
            max_attempts_quantity: expectWholeNumber(
                maxAttempts.max_attempts_quantity,
                'max_attempts.max_attempts_quantity',
                file,
            ),
            notify_message: expectString(maxAttempts.notify_message, 'max_attempts.notify_message', file),
            to_restart: expectString(maxAttempts.to_restart, 'max_attempts.to_restart', file),
            to_cancel: expectString(maxAttempts.to_cancel, 'max_attempts.to_cancel', file),
        },
        survey_questions: expectArray(record.survey_questions, 'survey_questions', file).map((question, index) =>
            parseSurveyQuestion(question, `survey_questions[${index}]`, file),
        ),
    };
}

function parseInput(value: unknown, where: string, file: string, group: ScenarioGroup): ScenarioInput {
    const record = expectRecord(value, where, file);
    const allowedTypes: readonly InputType[] = group === 'shared' ? SHARED_INPUT_TYPES : APP_ONLY_INPUT_TYPES;
    const type = expectOneOf(record.type, allowedTypes, `${where}.type`, file);

    switch (type) {
        case 'text':
            return {type, text: expectString(record.text, `${where}.text`, file)};
        case 'media':
            return {type, media: expectOneOf(record.media, MEDIA_KINDS, `${where}.media`, file)};
        case 'choose_option':
            return {
                type,
                question_id: expectString(record.question_id, `${where}.question_id`, file),
                option_number: expectWholeNumber(record.option_number, `${where}.option_number`, file),
            };
        case 'choose_recovery_option':
            return {type, option_number: expectWholeNumber(record.option_number, `${where}.option_number`, file)};
        case 'location':
        case 'skip_media':
            return {type};
    }
}

function parseBotMessage(value: unknown, where: string, file: string): BotMessage {
    const record = expectRecord(value, where, file);
    const kind = expectOneOf(record.kind, MESSAGE_KINDS, `${where}.kind`, file);

    if (kind === 'text') {
        return {kind, text: expectString(record.text, `${where}.text`, file)};
    }

    if (kind === 'question') {
        return {
            kind,
            question_id: expectString(record.question_id, `${where}.question_id`, file),
            prompt: expectString(record.prompt, `${where}.prompt`, file),
            options: expectStrings(record.options, `${where}.options`, file),
        };
    }

    return {
        kind,
        text: expectString(record.text, `${where}.text`, file),
        options: expectStrings(record.options, `${where}.options`, file),
    };
}

function parseOrder(value: unknown, where: string, file: string, group: ScenarioGroup): Order {
    const record = expectRecord(value, where, file);
    const allowedTypes: readonly OrderType[] = group === 'shared' ? SHARED_ORDER_TYPES : APP_ONLY_ORDER_TYPES;
    const type = expectOneOf(record.type, allowedTypes, `${where}.type`, file);

    if (type !== 'record_answer') {
        return {type};
    }

    const optionNumber = record.option_number;

    return {
        type,
        question_id: expectString(record.question_id, `${where}.question_id`, file),
        answer: expectString(record.answer, `${where}.answer`, file),
        option_number: optionNumber === null ? null : expectWholeNumber(optionNumber, `${where}.option_number`, file),
    };
}

function parseStep(value: unknown, where: string, file: string, group: ScenarioGroup): ScenarioStep {
    const record = expectRecord(value, where, file);
    const then = expectRecord(record.then, `${where}.then`, file);

    leaveOutOfSharedScenarios(record.before !== undefined, `${where}.before`, file, group);
    leaveOutOfSharedScenarios(record.bubble !== undefined, `${where}.bubble`, file, group);
    leaveOutOfSharedScenarios(then.allows !== undefined, `${where}.then.allows`, file, group);

    const step: ScenarioStep = {
        input: parseInput(record.input, `${where}.input`, file, group),
        bot_says: expectArray(record.bot_says, `${where}.bot_says`, file).map((message, index) =>
            parseBotMessage(message, `${where}.bot_says[${index}]`, file),
        ),
        orders: expectArray(record.orders, `${where}.orders`, file).map((order, index) =>
            parseOrder(order, `${where}.orders[${index}]`, file, group),
        ),
        then: {
            step: expectOneOf(then.step, STEP_NAMES, `${where}.then.step`, file),
            mistakes: expectWholeNumber(then.mistakes, `${where}.then.mistakes`, file),
        },
    };

    if (record.before !== undefined) {
        const before = expectRecord(record.before, `${where}.before`, file);
        step.before = {bot_changes_to: expectString(before.bot_changes_to, `${where}.before.bot_changes_to`, file)};
    }

    if (record.bubble !== undefined) {
        step.bubble = expectOneOf(record.bubble, BUBBLES, `${where}.bubble`, file);
    }

    if (then.allows !== undefined) {
        step.then.allows = expectArray(then.allows, `${where}.then.allows`, file).map((action, index) =>
            expectOneOf(action, ACTIONS, `${where}.then.allows[${index}]`, file),
        );
    }

    return step;
}

function parseScenario(value: unknown, file: string, group: ScenarioGroup): Scenario {
    const record = expectRecord(value, 'the scenario', file);
    const steps = expectArray(record.steps, 'steps', file);

    if (steps.length === 0) {
        fail(file, 'steps', 'a list with at least one step');
    }

    leaveOutOfSharedScenarios(record.bot === null, 'bot', file, group);

    return {
        file: path.basename(file),
        group,
        name: expectString(record.name, 'name', file),
        bot: record.bot === null ? null : expectString(record.bot, 'bot', file),
        steps: steps.map((step, index) => parseStep(step, `steps[${index}]`, file, group)),
    };
}

function jsonFilesIn(folder: string): string[] {
    if (!existsSync(folder)) {
        return [];
    }

    return readdirSync(folder)
        .filter((fileName) => fileName.endsWith('.json'))
        .sort()
        .map((fileName) => path.join(folder, fileName));
}

function readJson(file: string): unknown {
    return JSON.parse(readFileSync(file, 'utf8'));
}

export function loadBots(): Record<string, BotConfiguration> {
    const bots: Record<string, BotConfiguration> = {};

    for (const file of jsonFilesIn(path.join(SCENARIOS_ROOT, 'bots'))) {
        bots[path.basename(file, '.json')] = parseBot(readJson(file), file);
    }

    return bots;
}

export function loadScenarios(group: ScenarioGroup): Scenario[] {
    return jsonFilesIn(path.join(SCENARIOS_ROOT, 'scenarios', group)).map((file) =>
        parseScenario(readJson(file), file, group),
    );
}
