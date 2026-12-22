import {INITIAL_CONVERSATION, type ConversationState} from '@/features/bot/conversation';
import type {ChatRow, MessagePayload} from '@/features/chat/chat-db';
import {buildChatItems, reasonText} from '@/features/chat/chat-view';
import {historyCutoff, historyPointsNotOnThePhone} from '@/features/chat/history';
import {centeredTiles, mapPage, parseCenterMessage} from '@/features/location/map-page';
import type {AppBot, HistoryPage} from '@/lib/api';

jest.mock('@/features/maps/maps', () => ({serverMapsQuery: {queryKey: ['server', 'maps']}}));
jest.mock('@/features/sync/sync', () => ({CONVERSATION_KEPT_MS: 30 * 24 * 60 * 60 * 1000}));
jest.mock('@/lib/api', () => ({listMapPoints: jest.fn()}));
jest.mock('@/lib/query', () => ({queryClient: {refetchQueries: jest.fn()}, queryKeys: {history: (id: string) => ['history', id]}}));
jest.mock('@/features/location/leaflet-source', () => ({LEAFLET_SCRIPT: '/*leaflet*/', LEAFLET_STYLE: '/*style*/'}));
jest.mock('expo-constants', () => ({expoConfig: {version: '1.0.0'}}));

const BOT: AppBot = {
    start: 'Welcome',
    location: {prompt: 'Send your location', error_message: 'That is not a location'},
    media: {prompt: 'Send media', error_message: 'That is not media'},
    end: 'Thanks',
    max_attempts: {max_attempts_quantity: 3, notify_message: 'Too many', to_restart: 'Start again', to_cancel: 'Cancel'},
    survey_questions: [
        {id: 'condition', kind: 'single_choice', prompt: 'Condition?', error_message: 'Pick one', options: ['Good', 'Bad']},
        {id: 'comment', kind: 'free_text', prompt: 'Comment?', error_message: 'Write', options: []},
    ],
};

function row(id: number, sender: 'user' | 'bot', payload: MessagePayload, overrides: Partial<ChatRow> = {}): ChatRow {
    return {
        id,
        sender,
        payload,
        createdAt: 1_000 + id,
        pointAppId: 'p1',
        locationStatus: null,
        locationError: null,
        mediaStatus: null,
        mediaError: null,
        mediaFileName: null,
        mediaServerId: null,
        answerStatus: null,
        answerError: null,
        answerOptionNumber: null,
        ...overrides,
    };
}

const WAITING_CONDITION: ConversationState = {
    bot: BOT,
    step: 'waiting_answer',
    mistakes: 0,
    questionIndex: 0,
    hasPoint: true,
};

const CONDITION_QUESTION: MessagePayload = {
    kind: 'question',
    questionId: 'condition',
    prompt: 'Condition?',
    options: ['Good', 'Bad'],
};

describe('buildChatItems', () => {
    it('marks each part with what the server did with it, and the reason when it failed', () => {
        const items = buildChatItems(
            [
                row(1, 'user', {kind: 'location', latitude: 1, longitude: 2, notSaved: false}, {locationStatus: 'sent'}),
                row(2, 'user', {kind: 'media', media: 'photo', notSaved: false}, {mediaStatus: 'failed', mediaError: 'unsupported_media_type'}),
                row(3, 'user', {kind: 'answer', text: '1', questionId: 'condition'}, {answerStatus: 'pending'}),
            ],
            INITIAL_CONVERSATION,
        );

        expect(items.map((item) => ('mark' in item ? item.mark : null))).toEqual([
            {state: 'sent', reason: null},
            {state: 'failed', reason: 'This type of file is not supported.'},
            {state: 'pending', reason: null},
        ]);
    });

    it('shows what the bot did not use as not saved, without a mark or the file', () => {
        const [location, media] = buildChatItems(
            [
                row(1, 'user', {kind: 'location', latitude: 1, longitude: 2, notSaved: true}, {locationStatus: 'sent'}),
                row(2, 'user', {kind: 'media', media: 'video', notSaved: true}, {mediaFileName: 'kept.mp4'}),
            ],
            INITIAL_CONVERSATION,
        );

        expect(location).toMatchObject({kind: 'user_location', notSaved: true, mark: null});
        expect(media).toMatchObject({kind: 'user_media', notSaved: true, mark: null, source: {unavailable: true}});
    });

    it('takes the media from the phone while it waits, and from the server once sent', () => {
        const items = buildChatItems(
            [
                row(1, 'user', {kind: 'media', media: 'photo', notSaved: false}, {mediaStatus: 'pending', mediaFileName: 'a.jpg'}),
                row(2, 'user', {kind: 'media', media: 'photo', notSaved: false}, {mediaStatus: 'sent', mediaServerId: 'm-1'}),
                row(3, 'user', {kind: 'media', media: 'photo', notSaved: false}, {mediaStatus: 'sent'}),
            ],
            INITIAL_CONVERSATION,
        );

        expect(items.map((item) => (item.kind === 'user_media' ? item.source : null))).toEqual([
            {local: 'a.jpg'},
            {server: 'm-1'},
            {unavailable: true},
        ]);
    });

    it('lets only the question waiting for its answer be tapped, and marks the option chosen in earlier ones', () => {
        const items = buildChatItems(
            [
                row(1, 'bot', CONDITION_QUESTION, {pointAppId: 'p0', answerOptionNumber: 2}),
                row(2, 'bot', {kind: 'text', text: 'Welcome'}),
                row(3, 'bot', CONDITION_QUESTION),
            ],
            WAITING_CONDITION,
        );

        expect(items[0]).toMatchObject({kind: 'bot_question', tappable: false, chosen: 2});
        expect(items[2]).toMatchObject({kind: 'bot_question', tappable: true, chosen: null});
    });

    it('does not let a free text question or a question no longer waiting be tapped', () => {
        const items = buildChatItems([row(1, 'bot', CONDITION_QUESTION)], {...WAITING_CONDITION, questionIndex: 1});
        expect(items[0]).toMatchObject({tappable: false});
    });

    it('lets the offer to cancel or restart be tapped only while it waits for the choice', () => {
        const recovery: MessagePayload = {kind: 'recovery', text: 'Too many', options: ['Cancel', 'Start again']};

        expect(buildChatItems([row(1, 'bot', recovery)], {...WAITING_CONDITION, step: 'waiting_recovery'})[0]).toMatchObject({
            tappable: true,
        });
        expect(buildChatItems([row(1, 'bot', recovery)], INITIAL_CONVERSATION)[0]).toMatchObject({tappable: false});
    });
});

describe('reasonText', () => {
    it('names the reason the server gave, and says it could not send otherwise', () => {
        expect(reasonText('contributor_removed')).toBe('You can no longer contribute to this map.');
        expect(reasonText('point_rejected')).toBe('Not sent: its point was not accepted.');
        expect(reasonText('unexpected_418')).toBe('Could not send.');
        expect(reasonText(null)).toBe('Could not send.');
    });
});

describe('history', () => {
    it('asks the server only for points older than thirty days', () => {
        expect(historyCutoff(Date.UTC(2026, 11, 22, 12))).toBe('2026-11-22T12:00:00.000Z');
    });

    it('leaves out the points the phone still has', () => {
        const page = (ids: string[]): HistoryPage => ({
            points: ids.map((id) => ({id, time: '2026-11-01T10:00:00Z', latitude: 0, longitude: 0, message: null, media: null, survey_answers: []})),
            next: null,
        });

        expect(historyPointsNotOnThePhone([page(['a', 'b']), page(['c'])], ['b']).map((point) => point.id)).toEqual(['a', 'c']);
        expect(historyPointsNotOnThePhone(undefined, [])).toEqual([]);
    });
});

describe('map page', () => {
    it('carries Leaflet inside the page and centers the map on the place given', () => {
        const html = mapPage({latitude: -34.6, longitude: -58.4});

        expect(html).toContain('<script>/*leaflet*/</script>');
        expect(html).toContain('setView([-34.6, -58.4], 17)');
        expect(html).toContain('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
        expect(html).toContain('© OpenStreetMap contributors');
        expect(html).not.toMatch(/<script[^>]+src=/);
    });

    it('accepts only a real center from the map page', () => {
        expect(parseCenterMessage('{"latitude":-34.6,"longitude":-58.4}')).toEqual({latitude: -34.6, longitude: -58.4});
        expect(parseCenterMessage('{"latitude":"-34.6","longitude":-58.4}')).toBeNull();
        expect(parseCenterMessage('{"latitude":95,"longitude":0}')).toBeNull();
        expect(parseCenterMessage('not json')).toBeNull();
    });

    it('places four tiles so the point falls in the middle of the map shown', () => {
        const tiles = centeredTiles({latitude: 0, longitude: 0}, 1, 200);

        expect(tiles).toHaveLength(4);
        expect(tiles).toContainEqual({url: 'https://tile.openstreetmap.org/1/1/1.png', left: 100, top: 100});
        expect(tiles).toContainEqual({url: 'https://tile.openstreetmap.org/1/0/0.png', left: -156, top: -156});
    });

    it('takes the neighbour tile on the side the point is closer to', () => {
        const nearTheRightEdge = centeredTiles({latitude: -34.6, longitude: -58.37}, 16, 200);
        const columns = new Set(nearTheRightEdge.map((tile) => tile.url.split('/')[4]));

        expect(columns.size).toBe(2);
        for (const tile of nearTheRightEdge) {
            expect(tile.left).toBeLessThan(200);
            expect(tile.left + 256).toBeGreaterThan(0);
            expect(tile.top).toBeLessThan(200);
            expect(tile.top + 256).toBeGreaterThan(0);
        }
    });
});
