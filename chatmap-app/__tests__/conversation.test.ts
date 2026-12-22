import fs from 'fs';
import path from 'path';

import {
    allowedActions,
    INITIAL_CONVERSATION,
    stepConversation,
    type ConversationInput,
    type ConversationState,
    type Order,
} from '@/features/bot/conversation';
import type {AppBot} from '@/lib/api';

type ScenarioStep = {
    before?: {bot_changes_to: string | null};
    input: Record<string, unknown> & {type: string};
    bot_says: unknown[];
    orders: (Record<string, unknown> & {type: string})[];
    bubble?: string;
    then: {step: string; mistakes: number; allows?: string[]};
};

type Scenario = {name: string; bot: string | null; steps: ScenarioStep[]};

const SCENARIOS_ROOT = path.resolve(__dirname, '../../conversation-scenarios');
const ORDERS_BOTH_SIDES_HAVE = new Set(['record_answer']);
const APP_ONLY_INPUTS = new Set([
    'choose_option',
    'choose_recovery_option',
    'skip_media',
    'survey_closed',
    'point_rejected',
]);
const APP_ONLY_ORDERS = new Set(['create_point', 'attach_media', 'finish_point']);
const WHATSAPP_ONLY_ORDERS = new Set(['cancel_answers']);

function readJson<T>(file: string): T {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function deepFreeze<T>(value: T): T {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const child of Object.values(value as Record<string, unknown>)) {
            deepFreeze(child);
        }
    }
    return value;
}

function loadBot(name: string | null): AppBot | null {
    return name === null ? null : readJson<AppBot>(path.join(SCENARIOS_ROOT, 'bots', `${name}.json`));
}

function scenariosIn(folder: string): [string, Scenario][] {
    const directory = path.join(SCENARIOS_ROOT, 'scenarios', folder);
    return fs
        .readdirSync(directory)
        .filter((file) => file.endsWith('.json'))
        .sort()
        .map((file) => [file, readJson<Scenario>(path.join(directory, file))]);
}

function featuresOnlyOneSideHas(scenario: Scenario): string[] {
    const found: string[] = [];
    if (scenario.bot === null) found.push('a map without a bot');

    for (const step of scenario.steps) {
        if (step.before) found.push('before');
        if (step.bubble !== undefined) found.push('bubble');
        if (step.then.allows) found.push('then.allows');
        if (APP_ONLY_INPUTS.has(step.input.type)) found.push(`input ${step.input.type}`);
        for (const order of step.orders) {
            if (APP_ONLY_ORDERS.has(order.type) || WHATSAPP_ONLY_ORDERS.has(order.type)) {
                found.push(`order ${order.type}`);
            }
        }
    }

    return found;
}

function runScenario(scenario: Scenario, ordersToCompare: (order: Order) => boolean) {
    let currentBot = deepFreeze(loadBot(scenario.bot));
    let state: ConversationState = deepFreeze(INITIAL_CONVERSATION);

    scenario.steps.forEach((step, index) => {
        if (step.before) {
            currentBot = deepFreeze(loadBot(step.before.bot_changes_to));
        }

        const input = deepFreeze(structuredClone(step.input)) as unknown as ConversationInput;
        const result = stepConversation(state, input, currentBot);
        const where = `step ${index + 1} (${JSON.stringify(step.input)})`;

        expect({where, botSays: result.botSays}).toEqual({where, botSays: step.bot_says});
        expect({where, orders: result.orders.filter(ordersToCompare)}).toEqual({where, orders: step.orders});
        expect({where, step: result.state.step, mistakes: result.state.mistakes}).toEqual({
            where,
            step: step.then.step,
            mistakes: step.then.mistakes,
        });

        if (step.bubble !== undefined) {
            expect({where, bubble: result.bubble}).toEqual({where, bubble: step.bubble});
        }

        if (step.then.allows) {
            expect({where, allows: [...allowedActions(result.state, currentBot)].sort()}).toEqual({
                where,
                allows: [...step.then.allows].sort(),
            });
        }

        state = deepFreeze(result.state);
    });
}

describe('shared scenarios', () => {
    it.each(scenariosIn('shared'))('%s', (_file, scenario) => {
        expect(featuresOnlyOneSideHas(scenario)).toEqual([]);
        runScenario(scenario, (order) => ORDERS_BOTH_SIDES_HAVE.has(order.type));
    });
});

describe('app-only scenarios', () => {
    it.each(scenariosIn('app-only'))('%s', (_file, scenario) => {
        runScenario(scenario, () => true);
    });
});
