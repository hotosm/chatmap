import type {QueueAnswer, QueuePoint} from '@/features/sync/queue-db';
import {decide, nextPart, nextRetryDelay, type NextPart} from '@/features/sync/sync';

jest.mock('@/features/chat/conversation-db', () => ({tellConversationAboutItsPoint: jest.fn()}));
jest.mock('@/features/maps/maps-db', () => ({turnOffMapBot: jest.fn()}));
jest.mock('@/lib/api', () => ({addSurveyAnswer: jest.fn(), createPoint: jest.fn(), uploadMedia: jest.fn()}));
jest.mock('@/lib/connectivity', () => ({isOnlineNow: jest.fn(), onReconnect: jest.fn()}));
jest.mock('@/lib/db', () => ({readDb: jest.fn(), withTransaction: jest.fn()}));
jest.mock('@/lib/files', () => ({deleteMediaFile: jest.fn()}));

function answer(id: number): QueueAnswer {
    return {
        id,
        questionId: `q${id}`,
        questionText: `Question ${id}?`,
        answerText: 'Good',
        optionNumber: 1,
        options: ['Good', 'Bad'],
        answeredAt: 1_000 + id,
    };
}

function point(overrides: Partial<QueuePoint> = {}): QueuePoint {
    return {
        appGeneratedId: 'p1',
        mapId: 'm1',
        serverGeneratedId: null,
        latitude: -34.6,
        longitude: -58.4,
        createdAt: 1_000,
        locationStatus: 'pending',
        mediaStatus: null,
        mediaFileName: null,
        mediaCapturedAt: null,
        pendingAnswers: [],
        ...overrides,
    };
}

function partOf(found: NextPart | null): string | null {
    if (found === null) return null;
    return found.kind === 'answer'
        ? `${found.point.appGeneratedId}:answer:${found.answer.id}`
        : `${found.point.appGeneratedId}:${found.kind}`;
}

describe('nextPart', () => {
    it('finds nothing in an empty queue', () => {
        expect(nextPart([])).toBeNull();
    });

    it('sends the location first, then the media, then the answers in order', () => {
        expect(partOf(nextPart([point({mediaStatus: 'pending', pendingAnswers: [answer(1)]})]))).toBe('p1:location');

        const located = {locationStatus: 'sent' as const, serverGeneratedId: 'srv-1'};
        expect(partOf(nextPart([point({...located, mediaStatus: 'pending', pendingAnswers: [answer(1)]})]))).toBe(
            'p1:media',
        );
        expect(partOf(nextPart([point({...located, mediaStatus: 'sent', pendingAnswers: [answer(2), answer(3)]})]))).toBe(
            'p1:answer:2',
        );
    });

    it('sends the answers when the media was rejected', () => {
        const queue = [point({locationStatus: 'sent', serverGeneratedId: 'srv-1', mediaStatus: 'failed', pendingAnswers: [answer(1)]})];
        expect(partOf(nextPart(queue))).toBe('p1:answer:1');
    });

    it('takes the oldest point first, and a rejected point does not hold back the others', () => {
        const rejected = point({appGeneratedId: 'old', locationStatus: 'failed', pendingAnswers: [answer(1)]});
        const next = point({appGeneratedId: 'new'});

        expect(partOf(nextPart([point({appGeneratedId: 'old'}), next]))).toBe('old:location');
        expect(partOf(nextPart([rejected, next]))).toBe('new:location');
    });

    it('waits for the id of the server before sending media or answers', () => {
        const queue = [point({locationStatus: 'sent', serverGeneratedId: null, mediaStatus: 'pending'})];
        expect(nextPart(queue)).toBeNull();
    });
});

describe('nextRetryDelay', () => {
    it('waits five seconds, then twice as long each time, up to one minute', () => {
        expect([1, 2, 3, 4, 5, 6].map(nextRetryDelay)).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
    });
});

describe('decide', () => {
    const location: NextPart = {kind: 'location', point: point()};
    const media: NextPart = {kind: 'media', point: point({locationStatus: 'sent', serverGeneratedId: 'srv-1'})};
    const answerPart: NextPart = {
        kind: 'answer',
        point: point({locationStatus: 'sent', serverGeneratedId: 'srv-1'}),
        answer: answer(1),
    };

    it('tries again later when the server could not be reached', () => {
        for (const part of [location, media, answerPart]) {
            expect(decide(part, {ok: false, kind: 'retry'})).toEqual({retry: true});
        }
    });

    it('keeps the id the server gave to the point and to the media', () => {
        expect(decide(location, {ok: true, data: {serverGeneratedId: 'srv-1'}})).toEqual({
            retry: false,
            effects: [{type: 'location_sent', serverGeneratedId: 'srv-1'}],
        });
        expect(decide(media, {ok: true, data: {mediaServerId: null}})).toEqual({
            retry: false,
            effects: [{type: 'media_sent', mediaServerId: null}],
        });
    });

    it('ends the conversation of a rejected point', () => {
        expect(decide(location, {ok: false, kind: 'failed', code: 'contributor_removed'})).toEqual({
            retry: false,
            effects: [
                {type: 'location_failed', code: 'contributor_removed'},
                {type: 'end_conversation_of_point', event: 'point_rejected'},
            ],
        });
    });

    it('only marks rejected media or answers, so the rest still goes', () => {
        expect(decide(media, {ok: false, kind: 'failed', code: 'unsupported_media_type'})).toEqual({
            retry: false,
            effects: [{type: 'media_failed', code: 'unsupported_media_type'}],
        });
        expect(decide(answerPart, {ok: false, kind: 'failed', code: 'unexpected_400'})).toEqual({
            retry: false,
            effects: [{type: 'answer_failed', code: 'unexpected_400'}],
        });
    });

    it('ends the survey, turns the bot of the map off and tells the mapper when the survey was turned off', () => {
        expect(decide(answerPart, {ok: false, kind: 'failed', code: 'survey_closed'})).toEqual({
            retry: false,
            effects: [
                {type: 'answer_failed', code: 'survey_closed'},
                {type: 'end_conversation_of_point', event: 'survey_closed'},
                {type: 'turn_off_map_bot'},
                {type: 'tell_survey_turned_off'},
            ],
        });
    });
});
