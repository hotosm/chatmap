import {
    buildTimeline,
    type HistoryPoint,
    type Item,
    type PointStatus,
    type TimelineInput,
    type TranscriptEntry,
} from '@/timeline';

const SENT = {state: 'sent'} as const;
const WAITING = {state: 'waiting'} as const;
const NO_MARK = {state: 'none'} as const;

function inputWith(changes: Partial<TimelineInput> = {}): TimelineInput {
    return {
        transcript: [],
        points: [],
        deliveries: [],
        history: {points: [], status: 'ready', has_more: false},
        online: true,
        options_are_tappable: false,
        ...changes,
    };
}

function timeOf(id: number): number {
    return id * 1000;
}

function botText(id: number, text: string): TranscriptEntry {
    return {id, time: timeOf(id), sender: 'bot', kind: 'text', text};
}

function botQuestion(id: number, pointId: string, questionId: string, options: string[] = ['Good', 'Bad']): TranscriptEntry {
    return {
        id,
        time: timeOf(id),
        sender: 'bot',
        kind: 'question',
        point_id: pointId,
        question_id: questionId,
        prompt: `Prompt of ${questionId}`,
        options,
    };
}

function botRecovery(id: number): TranscriptEntry {
    return {id, time: timeOf(id), sender: 'bot', kind: 'recovery', text: 'Too many mistakes', options: ['Cancel', 'Start again']};
}

function userLocation(id: number, pointId: string | null): TranscriptEntry {
    return {id, time: timeOf(id), sender: 'user', kind: 'location', latitude: -34.6, longitude: -58.38, point_id: pointId};
}

function userMedia(id: number, pointId: string | null, file: string | null = null): TranscriptEntry {
    return {id, time: timeOf(id), sender: 'user', kind: 'media', media_kind: 'photo', point_id: pointId, file};
}

function userAnswer(
    id: number,
    pointId: string,
    questionId: string,
    optionNumber: number | null,
    cancelled = false,
): TranscriptEntry {
    return {
        id,
        time: timeOf(id),
        sender: 'user',
        kind: 'answer',
        point_id: pointId,
        question_id: questionId,
        text: optionNumber === null ? 'free words' : `${optionNumber}. an option`,
        option_number: optionNumber,
        cancelled,
    };
}

function recoveryChoice(id: number, optionNumber: number): TranscriptEntry {
    return {id, time: timeOf(id), sender: 'user', kind: 'recovery_choice', option_number: optionNumber, text: `${optionNumber}. a choice`};
}

function pointStatus(pointId: string, changes: Partial<PointStatus> = {}): PointStatus {
    return {point_id: pointId, server_id: null, location: SENT, media: null, answers: [], ...changes};
}

function historyPoint(serverId: string, changes: Partial<HistoryPoint> = {}): HistoryPoint {
    return {
        server_id: serverId,
        time: 1000,
        latitude: -34.7,
        longitude: -58.4,
        media: null,
        answers: [],
        ...changes,
    };
}

function kindsOf(items: Item[]): string[] {
    return items.map((item) => item.kind);
}

function itemOfKind<K extends Item['kind']>(items: Item[], kind: K): Extract<Item, {kind: K}> {
    const found = items.find((item): item is Extract<Item, {kind: K}> => item.kind === kind);

    if (found === undefined) {
        throw new Error(`No item of kind ${kind} in ${JSON.stringify(kindsOf(items))}`);
    }

    return found;
}

describe('the order of the timeline', () => {
    it('keeps the conversation in the order it was recorded', () => {
        const items = buildTimeline(inputWith({transcript: [botText(1, 'first'), botText(2, 'second'), botText(3, 'third')]}));

        expect(items.map((item) => item.key)).toEqual(['entry:1', 'entry:2', 'entry:3']);
    });

    it('puts the points of the server before the conversation, oldest first', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [botText(1, 'now')],
                history: {
                    points: [historyPoint('newer', {time: 3000}), historyPoint('older', {time: 2000})],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(items.map((item) => item.key)).toEqual([
            'history:older:location',
            'history:newer:location',
            'entry:1',
        ]);
    });

    it('puts the notices before everything else', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [botText(1, 'now')],
                history: {points: [historyPoint('server-1')], status: 'ready', has_more: true},
            }),
        );

        expect(kindsOf(items)).toEqual(['notice', 'user_location', 'bot_text']);
    });
});

describe('a point of the server', () => {
    it('shows its location, its media and each question with its answer, all with a check', () => {
        const items = buildTimeline(
            inputWith({
                history: {
                    points: [
                        historyPoint('server-1', {
                            media: {id: 'media-1', kind: 'photo'},
                            answers: [
                                {question: 'Condition?', answer: 'Bad', option_number: 2, options: ['Good', 'Bad', 'Unknown']},
                                {question: 'Comment?', answer: 'near the river', option_number: null, options: null},
                            ],
                        }),
                    ],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(items).toEqual([
            {kind: 'user_location', key: 'history:server-1:location', time: 1000, latitude: -34.7, longitude: -58.4, mark: SENT},
            {
                kind: 'user_media',
                key: 'history:server-1:media',
                time: 1000,
                media_kind: 'photo',
                source: {from: 'server', media_id: 'media-1'},
                mark: SENT,
            },
            {
                kind: 'bot_question',
                key: 'history:server-1:question:0',
                question_id: 'server-1:0',
                prompt: 'Condition?',
                options: ['Good', 'Bad', 'Unknown'],
                chosen_option_number: 2,
                tappable: false,
            },
            {kind: 'user_answer', key: 'history:server-1:answer:0', time: 1000, text: '2. Bad', mark: SENT},
            {
                kind: 'bot_question',
                key: 'history:server-1:question:1',
                question_id: 'server-1:1',
                prompt: 'Comment?',
                options: [],
                chosen_option_number: null,
                tappable: false,
            },
            {kind: 'user_answer', key: 'history:server-1:answer:1', time: 1000, text: 'near the river', mark: SENT},
        ]);
    });

    it('give the messages of the mapper the time of their entry, and no time to the bot', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [botText(1, 'Hi'), userLocation(2, 'point-1'), userAnswer(3, 'point-1', 'condition', 1)],
                points: [pointStatus('point-1', {answers: [{question_id: 'condition', state: SENT}]})],
            }),
        );

        expect(items.map((item) => ('time' in item ? item.time : null))).toEqual([null, 2000, 3000]);
    });

    it('give every message of a point of the history the time of that point', () => {
        const items = buildTimeline(
            inputWith({
                history: {
                    points: [
                        historyPoint('server-1', {
                            time: 5000,
                            media: {id: 'media-1', kind: 'photo'},
                            answers: [{question: 'Comment?', answer: 'near', option_number: null, options: null}],
                        }),
                    ],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(items.filter((item) => 'time' in item).map((item) => ('time' in item ? item.time : null))).toEqual([5000, 5000, 5000]);
        expect(kindsOf(items)).toEqual(['user_location', 'user_media', 'bot_question', 'user_answer']);
    });

    it.each([
        ['by its number when the number points at the text answered', 2, 'Bad', 2],
        ['by the text when the number points at another option, as the owner may have edited the question', 1, 'Bad', 2],
        ['by the text when the answer has no number', null, 'Bad', 2],
        ['as none when the text is not among the options any more', null, 'Gone', null],
    ])('marks the option chosen %s', (_description, optionNumber, answer, expected) => {
        const items = buildTimeline(
            inputWith({
                history: {
                    points: [
                        historyPoint('server-1', {
                            answers: [{question: 'Condition?', answer, option_number: optionNumber, options: ['Good', 'Bad']}],
                        }),
                    ],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(itemOfKind(items, 'bot_question').chosen_option_number).toBe(expected);
    });

    it('is not shown again when it belongs to a point of the conversation still on the phone', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1')],
                points: [pointStatus('point-1', {server_id: 'server-1'})],
                history: {points: [historyPoint('server-1')], status: 'ready', has_more: false},
            }),
        );

        expect(items.map((item) => item.key)).toEqual(['entry:1']);
    });

    it('is not shown again when it belongs to a delivered point of the conversation', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1')],
                deliveries: [{point_id: 'point-1', server_id: 'server-1'}],
                history: {points: [historyPoint('server-1'), historyPoint('server-2')], status: 'ready', has_more: false},
            }),
        );

        expect(items.map((item) => item.key)).toEqual(['history:server-2:location', 'entry:1']);
    });

    it('has its media unavailable without a connection', () => {
        const items = buildTimeline(
            inputWith({
                online: false,
                history: {
                    points: [historyPoint('server-1', {media: {id: 'media-1', kind: 'video'}})],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(itemOfKind(items, 'user_media').source).toEqual({from: 'unavailable', because: 'offline'});
    });
});

describe('the marks of what the mapper sent', () => {
    it.each([
        ['waiting', {state: 'waiting'}, {state: 'waiting'}],
        ['sent', {state: 'sent'}, {state: 'sent'}],
        [
            'rejected, with its reason and a way to dismiss it',
            {state: 'rejected', reason: 'not_authorized'},
            {state: 'rejected', reason: 'not_authorized', point_id: 'point-1', actions: ['dismiss']},
        ],
        [
            'stuck, with a way to retry or discard it',
            {state: 'stuck'},
            {state: 'stuck', point_id: 'point-1', actions: ['retry', 'discard']},
        ],
    ] as const)('show the location of a point on the phone as %s', (_description, locationState, expectedMark) => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1')],
                points: [pointStatus('point-1', {location: locationState})],
            }),
        );

        expect(itemOfKind(items, 'user_location').mark).toEqual(expectedMark);
    });

    it('take the mark of the media and of each answer from their own state', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [
                    userLocation(1, 'point-1'),
                    userMedia(2, 'point-1'),
                    userAnswer(3, 'point-1', 'condition', 1),
                    userAnswer(4, 'point-1', 'comment', null),
                ],
                points: [
                    pointStatus('point-1', {
                        media: {file: 'file:///photo.jpg', state: WAITING},
                        answers: [
                            {question_id: 'condition', state: SENT},
                            {question_id: 'comment', state: {state: 'rejected', reason: 'survey_closed'}},
                        ],
                    }),
                ],
            }),
        );

        expect(items.map((item) => ('mark' in item ? item.mark.state : null))).toEqual([
            'sent',
            'waiting',
            'sent',
            'rejected',
        ]);
    });

    it('show nothing but the alert on the location when the point is rejected', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1'), userMedia(2, 'point-1'), userAnswer(3, 'point-1', 'condition', 1)],
                points: [
                    pointStatus('point-1', {
                        location: {state: 'rejected', reason: 'not_authorized'},
                        media: {file: 'file:///photo.jpg', state: WAITING},
                        answers: [{question_id: 'condition', state: WAITING}],
                    }),
                ],
            }),
        );

        expect(items.map((item) => ('mark' in item ? item.mark.state : null))).toEqual(['rejected', 'none', 'none']);
    });

    it('show an alert only on the media when only the media is rejected', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1'), userMedia(2, 'point-1')],
                points: [
                    pointStatus('point-1', {
                        media: {file: 'file:///photo.jpg', state: {state: 'rejected', reason: 'unsupported_media_type'}},
                    }),
                ],
            }),
        );

        expect(items.map((item) => ('mark' in item ? item.mark.state : null))).toEqual(['sent', 'rejected']);
    });

    it('put a check on every part of a delivered point', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userLocation(1, 'point-1'), userMedia(2, 'point-1'), userAnswer(3, 'point-1', 'condition', 1)],
                deliveries: [{point_id: 'point-1', server_id: 'server-1'}],
            }),
        );

        expect(items.map((item) => ('mark' in item ? item.mark.state : null))).toEqual(['sent', 'sent', 'sent']);
    });

    it('mark as not saved a location or media the bot did not use, and give a text no mark', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [
                    userLocation(1, null),
                    userMedia(2, null, 'file:///unused.jpg'),
                    {id: 3, time: timeOf(3), sender: 'user', kind: 'text', text: 'hello'},
                ],
            }),
        );

        expect(items).toEqual([
            {kind: 'user_location', key: 'entry:1', time: 1000, latitude: -34.6, longitude: -58.38, mark: {state: 'not_saved'}},
            {
                kind: 'user_media',
                key: 'entry:2',
                time: 2000,
                media_kind: 'photo',
                source: {from: 'file', file: 'file:///unused.jpg'},
                mark: {state: 'not_saved'},
            },
            {kind: 'user_text', key: 'entry:3', time: 3000, text: 'hello'},
        ]);
    });

    it('give no mark to the answers the mapper cancelled', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userAnswer(1, 'point-1', 'condition', 1, true)],
                points: [pointStatus('point-1', {answers: []})],
            }),
        );

        expect(itemOfKind(items, 'user_answer').mark).toEqual(NO_MARK);
    });

    it('give no mark to a cancelled answer even when the point still has it as sent', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userAnswer(1, 'point-1', 'condition', 1, true)],
                points: [pointStatus('point-1', {answers: [{question_id: 'condition', state: SENT}]})],
            }),
        );

        expect(itemOfKind(items, 'user_answer').mark).toEqual(NO_MARK);
    });
});

describe('where the media of a point comes from', () => {
    it('is its own file while the point is on the phone', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userMedia(1, 'point-1')],
                points: [pointStatus('point-1', {media: {file: 'file:///photo.jpg', state: WAITING}})],
            }),
        );

        expect(itemOfKind(items, 'user_media').source).toEqual({from: 'file', file: 'file:///photo.jpg'});
    });

    it('is the copy of the server once the point is delivered and the history has it', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userMedia(1, 'point-1')],
                deliveries: [{point_id: 'point-1', server_id: 'server-1'}],
                history: {
                    points: [historyPoint('server-1', {media: {id: 'media-1', kind: 'photo'}})],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(itemOfKind(items, 'user_media').source).toEqual({from: 'server', media_id: 'media-1'});
    });

    it('is unavailable without a connection once the point is delivered', () => {
        const items = buildTimeline(
            inputWith({
                online: false,
                transcript: [userMedia(1, 'point-1')],
                deliveries: [{point_id: 'point-1', server_id: 'server-1'}],
                history: {
                    points: [historyPoint('server-1', {media: {id: 'media-1', kind: 'photo'}})],
                    status: 'ready',
                    has_more: false,
                },
            }),
        );

        expect(itemOfKind(items, 'user_media').source).toEqual({from: 'unavailable', because: 'offline'});
    });

    it('is unavailable, not loaded yet, when the history does not have the delivered point', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [userMedia(1, 'point-1')],
                deliveries: [{point_id: 'point-1', server_id: 'server-1'}],
            }),
        );

        expect(itemOfKind(items, 'user_media').source).toEqual({from: 'unavailable', because: 'not_loaded'});
    });
});

describe('the questions of the bot', () => {
    it('show the option the mapper chose, typed or tapped', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [botQuestion(1, 'point-1', 'condition'), userAnswer(2, 'point-1', 'condition', 2)],
            }),
        );

        expect(itemOfKind(items, 'bot_question').chosen_option_number).toBe(2);
    });

    it('show a question of the same point only as answered as its last copy, when it was asked again after a mistake', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [
                    botQuestion(1, 'point-1', 'condition'),
                    botText(2, 'Pick a number from the list'),
                    botQuestion(3, 'point-1', 'condition'),
                    userAnswer(4, 'point-1', 'condition', 1),
                ],
            }),
        );

        expect(
            items.filter((item) => item.kind === 'bot_question').map((item) => item.chosen_option_number),
        ).toEqual([null, 1]);
    });

    it('do not mix the answers of two points that were asked the same question', () => {
        const items = buildTimeline(
            inputWith({
                transcript: [
                    botQuestion(1, 'point-1', 'condition'),
                    userAnswer(2, 'point-1', 'condition', 1),
                    botQuestion(3, 'point-2', 'condition'),
                ],
            }),
        );

        expect(
            items.filter((item) => item.kind === 'bot_question').map((item) => item.chosen_option_number),
        ).toEqual([1, null]);
    });

    it('can be tapped only the last one, only while it waits for an answer, and only when the screen allows it', () => {
        const waiting = inputWith({
            options_are_tappable: true,
            transcript: [botQuestion(1, 'point-1', 'condition'), userAnswer(2, 'point-1', 'condition', 1), botQuestion(3, 'point-1', 'other')],
        });

        const tappableOf = (input: TimelineInput) =>
            buildTimeline(input)
                .filter((item) => item.kind === 'bot_question')
                .map((item) => item.tappable);

        expect(tappableOf(waiting)).toEqual([false, true]);
        expect(tappableOf({...waiting, options_are_tappable: false})).toEqual([false, false]);
        expect(
            tappableOf({...waiting, transcript: [...waiting.transcript, userAnswer(4, 'point-1', 'other', 2)]}),
        ).toEqual([false, false]);
    });

    it('cannot be tapped in the copy asked before, when the same question was asked again', () => {
        const items = buildTimeline(
            inputWith({
                options_are_tappable: true,
                transcript: [
                    botQuestion(1, 'point-1', 'condition'),
                    botText(2, 'Pick a number from the list'),
                    botQuestion(3, 'point-1', 'condition'),
                ],
            }),
        );

        expect(items.filter((item) => item.kind === 'bot_question').map((item) => item.tappable)).toEqual([false, true]);
    });

    it('cannot be tapped when the question has no options', () => {
        const items = buildTimeline(
            inputWith({options_are_tappable: true, transcript: [botQuestion(1, 'point-1', 'comment', [])]}),
        );

        expect(itemOfKind(items, 'bot_question').tappable).toBe(false);
    });

    it('show the option chosen in the recovery, and let tap it only while it waits', () => {
        const waiting = inputWith({options_are_tappable: true, transcript: [botRecovery(1)]});
        const chosen = inputWith({options_are_tappable: true, transcript: [botRecovery(1), recoveryChoice(2, 2)]});

        expect(itemOfKind(buildTimeline(waiting), 'bot_recovery')).toMatchObject({chosen_option_number: null, tappable: true});
        expect(itemOfKind(buildTimeline(chosen), 'bot_recovery')).toMatchObject({chosen_option_number: 2, tappable: false});
    });

    it('show what the mapper chose in the recovery as a message of their own', () => {
        const items = buildTimeline(inputWith({transcript: [botRecovery(1), recoveryChoice(2, 1)]}));

        expect(items[1]).toEqual({kind: 'user_text', key: 'entry:2', time: 2000, text: '1. a choice'});
    });
});

describe('the notices', () => {
    function noticesOf(input: TimelineInput): string[] {
        return buildTimeline(input).flatMap((item) => (item.kind === 'notice' ? [item.notice] : []));
    }

    it('offer to load more when the server has older points', () => {
        expect(noticesOf(inputWith({history: {points: [], status: 'ready', has_more: true}}))).toEqual(['load_more']);
    });

    it('say that more are loading', () => {
        expect(noticesOf(inputWith({history: {points: [], status: 'loading_more', has_more: true}}))).toEqual([
            'loading_more',
        ]);
    });

    it('say that the history is not available offline when there is nothing else to show', () => {
        expect(noticesOf(inputWith({online: false}))).toEqual(['history_offline']);
        expect(noticesOf(inputWith({online: false, transcript: [botText(1, 'hello')]}))).toEqual([]);
    });

    it('say that the history could not be loaded', () => {
        expect(noticesOf(inputWith({history: {points: [], status: 'failed', has_more: false}}))).toEqual([
            'history_failed',
        ]);
    });

    it('say that the mapper no longer has access', () => {
        expect(noticesOf(inputWith({history: {points: [], status: 'forbidden', has_more: false}}))).toEqual([
            'no_access',
        ]);
    });

    it('have none when there is nothing to say', () => {
        expect(noticesOf(inputWith({transcript: [botText(1, 'hello')]}))).toEqual([]);
    });
});

describe('the timeline as a function', () => {
    it('changes nothing of what it is given', () => {
        const frozen = <T,>(value: T): T => {
            if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
                Object.freeze(value);
                Object.values(value).forEach(frozen);
            }

            return value;
        };

        expect(() =>
            buildTimeline(
                frozen(
                    inputWith({
                        options_are_tappable: true,
                        transcript: [
                            userLocation(1, 'point-1'),
                            userMedia(2, 'point-1'),
                            botQuestion(3, 'point-1', 'condition'),
                            userAnswer(4, 'point-1', 'condition', 1),
                            botQuestion(5, 'point-1', 'comment', []),
                            botRecovery(6),
                        ],
                        points: [pointStatus('point-1', {server_id: 'server-1', media: {file: 'file:///photo.jpg', state: WAITING}})],
                        history: {points: [historyPoint('server-2')], status: 'ready', has_more: true},
                    }),
                ),
            ),
        ).not.toThrow();
    });
});
