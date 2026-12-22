import type {ConversationState, MediaKind} from '@/features/bot/conversation';
import type {PartStatus} from '@/features/sync/queue-db';

import type {ChatRow} from './chat-db';

export type Mark = {state: PartStatus; reason: string | null};

export type MediaSource = {local: string} | {server: string} | {unavailable: true};

export type ChatItem =
    | {kind: 'user_text'; id: string; text: string; at: number}
    | {kind: 'user_answer'; id: string; text: string; at: number; mark: Mark | null}
    | {kind: 'user_location'; id: string; latitude: number; longitude: number; at: number; notSaved: boolean; mark: Mark | null}
    | {kind: 'user_media'; id: string; media: MediaKind; at: number; notSaved: boolean; mark: Mark | null; source: MediaSource}
    | {kind: 'bot_text'; id: string; text: string}
    | {kind: 'bot_question'; id: string; questionId: string; prompt: string; options: string[]; chosen: number | null; tappable: boolean}
    | {kind: 'bot_recovery'; id: string; text: string; options: string[]; tappable: boolean};

const REASONS: Record<string, string> = {
    contributor_removed: 'You can no longer contribute to this map.',
    not_authorized: 'You cannot send points to this map.',
    map_not_found: 'This map no longer exists.',
    point_not_found: 'The point is no longer on the server.',
    survey_closed: 'The survey for this map was turned off.',
    unsupported_media_type: 'This type of file is not supported.',
    file_missing: 'The file is no longer on the phone.',
    point_rejected: 'Not sent: its point was not accepted.',
};

const COULD_NOT_SEND = 'Could not send.';

export function reasonText(code: string | null): string {
    return code === null ? COULD_NOT_SEND : (REASONS[code] ?? COULD_NOT_SEND);
}

function markOf(status: PartStatus | null, error: string | null): Mark | null {
    if (status === null) return null;
    return {state: status, reason: status === 'failed' ? reasonText(error) : null};
}

function mediaSourceOf(row: ChatRow): MediaSource {
    if (row.mediaFileName) return {local: row.mediaFileName};
    if (row.mediaServerId) return {server: row.mediaServerId};
    return {unavailable: true};
}

function lastTappableRowId(rows: readonly ChatRow[]): number | null {
    for (let index = rows.length - 1; index >= 0; index--) {
        const kind = rows[index].payload.kind;
        if (kind === 'question' || kind === 'recovery') return rows[index].id;
    }
    return null;
}

function waitingQuestionId(conversation: ConversationState): string | null {
    if (conversation.step !== 'waiting_answer') return null;
    return conversation.bot?.survey_questions[conversation.questionIndex]?.id ?? null;
}

export function buildChatItems(rows: readonly ChatRow[], conversation: ConversationState): ChatItem[] {
    const lastAskingRowId = lastTappableRowId(rows);
    const questionWaiting = waitingQuestionId(conversation);

    return rows.map((row): ChatItem => {
        const id = String(row.id);
        const {payload} = row;

        switch (payload.kind) {
            case 'text':
                return row.sender === 'user'
                    ? {kind: 'user_text', id, text: payload.text, at: row.createdAt}
                    : {kind: 'bot_text', id, text: payload.text};
            case 'answer':
                return {kind: 'user_answer', id, text: payload.text, at: row.createdAt, mark: markOf(row.answerStatus, row.answerError)};
            case 'location':
                return {
                    kind: 'user_location',
                    id,
                    latitude: payload.latitude,
                    longitude: payload.longitude,
                    at: row.createdAt,
                    notSaved: payload.notSaved,
                    mark: payload.notSaved ? null : markOf(row.locationStatus, row.locationError),
                };
            case 'media':
                return {
                    kind: 'user_media',
                    id,
                    media: payload.media,
                    at: row.createdAt,
                    notSaved: payload.notSaved,
                    mark: payload.notSaved ? null : markOf(row.mediaStatus, row.mediaError),
                    source: payload.notSaved ? {unavailable: true} : mediaSourceOf(row),
                };
            case 'question':
                return {
                    kind: 'bot_question',
                    id,
                    questionId: payload.questionId,
                    prompt: payload.prompt,
                    options: payload.options,
                    chosen: row.answerOptionNumber,
                    tappable:
                        row.id === lastAskingRowId && payload.options.length > 0 && questionWaiting === payload.questionId,
                };
            case 'recovery':
                return {
                    kind: 'bot_recovery',
                    id,
                    text: payload.text,
                    options: payload.options,
                    tappable: row.id === lastAskingRowId && conversation.step === 'waiting_recovery',
                };
        }
    });
}
