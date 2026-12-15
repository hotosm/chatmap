import {
    allowed,
    startConversation,
    step,
    type Bot,
    type Conversation,
    type ConversationInput,
    type Order,
} from '@/conversation';

import {loadBots, loadScenarios, type Scenario, type ScenarioInput} from '../test-support/scenarios';

const bots = loadBots();
const sharedScenarios = loadScenarios('shared');
const appOnlyScenarios = loadScenarios('app-only');

const ORDERS_BOTH_SIDES_HAVE = ['record_answer', 'cancel_answers'];

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        Object.freeze(value);
        Object.values(value).forEach(deepFreeze);
    }

    return value;
}

function conversationInputOf(input: ScenarioInput, pointId: string): ConversationInput {
    return input.type === 'location' ? {type: 'location', point_id: pointId} : input;
}

function withoutPointId(order: Order): Record<string, unknown> {
    return Object.fromEntries(Object.entries(order).filter(([key]) => key !== 'point_id'));
}

function playScenario(scenario: Scenario): void {
    let conversation: Conversation = startConversation();
    let currentBot: Bot | null = scenario.bot === null ? null : bots[scenario.bot];
    let pointOfTheConversation: string | null = null;

    scenario.steps.forEach((scenarioStep, index) => {
        const stepNumber = index + 1;
        const pointId = `point-${stepNumber}`;

        if (scenarioStep.before) {
            currentBot = bots[scenarioStep.before.bot_changes_to];
        }

        const result = step(
            deepFreeze(conversation),
            deepFreeze(conversationInputOf(scenarioStep.input, pointId)),
            deepFreeze(currentBot),
        );
        conversation = result.conversation;

        const ordersToCompare =
            scenario.group === 'shared'
                ? result.orders.filter((order) => ORDERS_BOTH_SIDES_HAVE.includes(order.type))
                : result.orders;

        expect({
            step: stepNumber,
            input: scenarioStep.input,
            bot_says: result.bot_says,
            orders: ordersToCompare.map(withoutPointId),
            then: {step: conversation.step, mistakes: conversation.mistakes},
        }).toEqual({
            step: stepNumber,
            input: scenarioStep.input,
            bot_says: scenarioStep.bot_says,
            orders: scenarioStep.orders,
            then: {step: scenarioStep.then.step, mistakes: scenarioStep.then.mistakes},
        });

        for (const order of result.orders) {
            if (order.type === 'create_point') {
                expect({step: stepNumber, point_id: order.point_id}).toEqual({step: stepNumber, point_id: pointId});
                pointOfTheConversation = order.point_id;
            } else {
                expect({step: stepNumber, point_id: order.point_id}).toEqual({
                    step: stepNumber,
                    point_id: pointOfTheConversation,
                });
            }
        }

        if (scenario.group === 'app-only' && scenarioStep.bubble !== undefined) {
            expect({step: stepNumber, bubble: result.bubble}).toEqual({step: stepNumber, bubble: scenarioStep.bubble});
        }

        if (scenario.group === 'app-only' && scenarioStep.then.allows !== undefined) {
            expect({step: stepNumber, allows: [...allowed(conversation, currentBot)].sort()}).toEqual({
                step: stepNumber,
                allows: [...scenarioStep.then.allows].sort(),
            });
        }
    });
}

function text(value: string): ConversationInput {
    return {type: 'text', text: value};
}

function conversationAtTheFirstQuestion(): Conversation {
    const inputs: ConversationInput[] = [
        text('hello'),
        {type: 'location', point_id: 'point-1'},
        {type: 'media', media: 'photo'},
    ];

    return inputs.reduce(
        (conversation, input) => step(conversation, input, bots['with-survey']).conversation,
        startConversation(),
    );
}

function conversationWaitingForTheRecoveryChoice(): Conversation {
    const mistakes: ConversationInput[] = [text('9'), text('9'), text('9'), text('9')];

    return mistakes.reduce(
        (conversation, input) => step(conversation, input, bots['with-survey']).conversation,
        conversationAtTheFirstQuestion(),
    );
}

describe('the conversation run on the scenarios both sides share', () => {
    it.each(sharedScenarios.map((scenario) => [scenario.name, scenario] as const))('%s', (_name, scenario) => {
        playScenario(scenario);
    });
});

describe('the conversation run on the scenarios of the app only', () => {
    it.each(appOnlyScenarios.map((scenario) => [scenario.name, scenario] as const))('%s', (_name, scenario) => {
        playScenario(scenario);
    });
});

describe('the number of an option in a single choice question', () => {
    it.each([
        ['1', 'Good'],
        ['3', 'Unknown'],
        [' 2 ', 'Bad'],
        ['02', 'Bad'],
    ])('reads "%s" as the option %s', (typed, answer) => {
        const result = step(conversationAtTheFirstQuestion(), text(typed), bots['with-survey']);

        expect(result.orders).toMatchObject([{type: 'record_answer', answer}]);
    });

    it.each(['0', '4', '99999999999999999999', '2.', 'two', 'Bad', '-1', '1 2'])(
        'does not read "%s" as an option, and counts a mistake',
        (typed) => {
            const result = step(conversationAtTheFirstQuestion(), text(typed), bots['with-survey']);

            expect(result.orders).toEqual([]);
            expect(result.conversation).toMatchObject({step: 'waiting_answer', mistakes: 1});
        },
    );
});

describe('what the screen may offer', () => {
    it('is text, location and media to a bot that has not started', () => {
        expect(allowed(startConversation(), bots['with-survey']).sort()).toEqual(['location', 'media', 'text']);
    });

    it('is only the location to a map without a bot that has not started', () => {
        expect(allowed(startConversation(), null)).toEqual(['location']);
    });
});

describe('the recovery choice', () => {
    it('ignores a tap on an option that is neither cancel nor restart', () => {
        const waiting = conversationWaitingForTheRecoveryChoice();

        const result = step(waiting, {type: 'choose_recovery_option', option_number: 3}, bots['with-survey']);

        expect(result).toMatchObject({conversation: waiting, bot_says: [], orders: [], bubble: 'none'});
    });

    it.each([
        ['typing the number of the first option', text('1'), 1],
        ['typing the number of the second option', text(' 2 '), 2],
        ['tapping the first option', {type: 'choose_recovery_option', option_number: 1} as ConversationInput, 1],
        ['tapping the second option', {type: 'choose_recovery_option', option_number: 2} as ConversationInput, 2],
    ])('tells which option was chosen by %s', (_description, input, chosen) => {
        const result = step(conversationWaitingForTheRecoveryChoice(), input, bots['with-survey']);

        expect(result.recovery_choice).toBe(chosen);
    });

    it.each([
        ['typing what is not a number of an option', text('cancel')],
        ['tapping an option that does not exist', {type: 'choose_recovery_option', option_number: 3} as ConversationInput],
        ['sending a location', {type: 'location', point_id: 'point-9'} as ConversationInput],
    ])('tells no option was chosen by %s', (_description, input) => {
        const result = step(conversationWaitingForTheRecoveryChoice(), input, bots['with-survey']);

        expect(result.recovery_choice).toBeNull();
    });

    it('tells no option was chosen in the steps that have no recovery', () => {
        const result = step(conversationAtTheFirstQuestion(), text('1'), bots['with-survey']);

        expect(result.recovery_choice).toBeNull();
    });

    it('restarts without a greeting when the map has no bot any more, and finishes the earlier point', () => {
        const result = step(
            conversationWaitingForTheRecoveryChoice(),
            {type: 'choose_recovery_option', option_number: 2},
            null,
        );

        expect(result.bot_says).toEqual([]);
        expect(result.orders).toEqual([{type: 'finish_point', point_id: 'point-1'}]);
        expect(result.conversation.step).toBe('idle');
    });
});
