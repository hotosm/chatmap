import {
    loadBots,
    loadScenarios,
    type BotConfiguration,
    type Scenario,
    type SurveyQuestion,
} from '../test-support/scenarios';

const bots = loadBots();
const sharedScenarios = loadScenarios('shared');
const appOnlyScenarios = loadScenarios('app-only');
const allScenarios = [...sharedScenarios, ...appOnlyScenarios];

function botOf(scenario: Scenario): BotConfiguration | null {
    return scenario.bot === null ? null : bots[scenario.bot];
}

function questionsOf(scenario: Scenario): SurveyQuestion[] {
    return botOf(scenario)?.survey_questions ?? [];
}

describe('the bot configurations of the conversation scenarios', () => {
    it('are the two the scenarios name: with a survey and without one', () => {
        expect(Object.keys(bots).sort()).toEqual(['with-survey', 'without-survey']);
    });

    it('give the bot with a survey two questions and the bot without one none', () => {
        expect(bots['with-survey'].survey_questions.map((question) => question.kind)).toEqual([
            'single_choice',
            'free_text',
        ]);
        expect(bots['without-survey'].survey_questions).toEqual([]);
    });

    it('give a single choice question its options and a free text question none', () => {
        for (const bot of Object.values(bots)) {
            for (const question of bot.survey_questions) {
                expect(question.options.length > 0).toBe(question.kind === 'single_choice');
            }
        }
    });
});

describe('the conversation scenarios', () => {
    it('are found in both folders', () => {
        expect(sharedScenarios.length).toBeGreaterThan(0);
        expect(appOnlyScenarios.length).toBeGreaterThan(0);
    });

    it('each have a name of their own', () => {
        const names = allScenarios.map((scenario) => scenario.name);

        expect(new Set(names).size).toBe(names.length);
    });

    it('each have a file name of their own', () => {
        const files = allScenarios.map((scenario) => scenario.file);

        expect(new Set(files).size).toBe(files.length);
    });

    it('name a bot configuration that exists, or none for a map without a bot', () => {
        for (const scenario of allScenarios) {
            if (scenario.bot !== null) {
                expect(Object.keys(bots)).toContain(scenario.bot);
            }
        }
    });

    it('only change the bot to a bot configuration that exists', () => {
        for (const scenario of allScenarios) {
            for (const step of scenario.steps) {
                if (step.before) {
                    expect(Object.keys(bots)).toContain(step.before.bot_changes_to);
                }
            }
        }
    });

    it('only ask, answer and choose among the questions of their own bot', () => {
        for (const scenario of allScenarios) {
            const questionIds = questionsOf(scenario).map((question) => question.id);

            for (const step of scenario.steps) {
                if (step.input.type === 'choose_option') {
                    expect(questionIds).toContain(step.input.question_id);
                }

                for (const message of step.bot_says) {
                    if (message.kind === 'question') {
                        expect(questionIds).toContain(message.question_id);
                    }
                }

                for (const order of step.orders) {
                    if (order.type === 'record_answer') {
                        expect(questionIds).toContain(order.question_id);
                    }
                }
            }
        }
    });

    it('choose an option number the question has', () => {
        for (const scenario of allScenarios) {
            for (const step of scenario.steps) {
                if (step.input.type !== 'choose_option') {
                    continue;
                }

                const chosen = step.input;
                const question = questionsOf(scenario).find((candidate) => candidate.id === chosen.question_id);

                expect(chosen.option_number).toBeGreaterThanOrEqual(1);

                if (question?.kind === 'single_choice') {
                    expect(chosen.option_number).toBeLessThanOrEqual(question.options.length);
                }
            }
        }
    });

    it('record the answer of a single choice question as the option its number says', () => {
        for (const scenario of allScenarios) {
            for (const step of scenario.steps) {
                for (const order of step.orders) {
                    if (order.type !== 'record_answer') {
                        continue;
                    }

                    const question = questionsOf(scenario).find((candidate) => candidate.id === order.question_id);

                    if (question?.kind === 'single_choice') {
                        expect(question.options[(order.option_number ?? 0) - 1]).toBe(order.answer);
                    } else {
                        expect(order.option_number).toBeNull();
                    }
                }
            }
        }
    });

    it('offer after too many mistakes the message of their bot with cancel first and restart second', () => {
        for (const scenario of allScenarios) {
            for (const step of scenario.steps) {
                for (const message of step.bot_says) {
                    if (message.kind !== 'recovery') {
                        continue;
                    }

                    const bot = botOf(scenario);

                    expect(bot).not.toBeNull();
                    expect(message.text).toBe(bot?.max_attempts.notify_message);
                    expect(message.options).toEqual([bot?.max_attempts.to_cancel, bot?.max_attempts.to_restart]);
                }
            }
        }
    });

    it('never count more mistakes in a row than their bot allows, and none without a bot', () => {
        for (const scenario of allScenarios) {
            const allowed = botOf(scenario)?.max_attempts.max_attempts_quantity ?? 0;

            for (const step of scenario.steps) {
                expect(step.then.mistakes).toBeLessThanOrEqual(allowed);
            }
        }
    });

    it('choose a recovery option only while the conversation waits for that choice', () => {
        for (const scenario of allScenarios) {
            let stepBefore = 'idle';

            for (const step of scenario.steps) {
                if (step.input.type === 'choose_recovery_option') {
                    expect(stepBefore).toBe('waiting_recovery');
                    expect([1, 2]).toContain(step.input.option_number);
                }

                stepBefore = step.then.step;
            }
        }
    });
});
