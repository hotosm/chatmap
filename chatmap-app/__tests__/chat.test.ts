import {INITIAL_CONVERSATION, type ConversationState} from '@/features/bot/conversation';
import type {ChatRow, MessagePayload} from '@/features/chat/chat-db';
import {buildChatItems, reasonText} from '@/features/chat/chat-view';
import type {AppBot} from '@/lib/api';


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
