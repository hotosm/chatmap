import {Alert, AppState} from 'react-native';
import type {SQLiteDatabase} from 'expo-sqlite';

import {tellConversationAboutItsPoint} from '@/features/chat/conversation-db';
import {turnOffMapBot} from '@/features/maps/maps-db';
import {addSurveyAnswer, createPoint, uploadMedia, type ApiResult} from '@/lib/api';
import {isOnlineNow, onReconnect} from '@/lib/connectivity';
import {readDb, withTransaction} from '@/lib/db';
import {deleteMediaFile} from '@/lib/files';

import {
    deleteExpiredConversations,
    markAnswerFailed,
    markAnswerSent,
    markLocationFailed,
    markLocationSent,
    markMediaFailed,
    markMediaSent,
    readQueue,
    type QueueAnswer,
    type QueuePoint,
} from './queue-db';

export type NextPart =
    | {kind: 'location'; point: QueuePoint}
    | {kind: 'media'; point: QueuePoint}
    | {kind: 'answer'; point: QueuePoint; answer: QueueAnswer};

export type Effect =
    | {type: 'location_sent'; serverGeneratedId: string}
    | {type: 'location_failed'; code: string}
    | {type: 'media_sent'; mediaServerId: string | null}
    | {type: 'media_failed'; code: string}
    | {type: 'answer_sent'}
    | {type: 'answer_failed'; code: string}
    | {type: 'end_conversation_of_point'; event: 'point_rejected' | 'survey_closed'}
    | {type: 'turn_off_map_bot'}
    | {type: 'tell_survey_turned_off'};

export type Decision = {retry: true} | {retry: false; effects: Effect[]};

type SentData = {serverGeneratedId: string} | {mediaServerId: string | null} | null;

export const SURVEY_CLOSED = 'survey_closed';
export const SURVEY_TURNED_OFF_NOTICE = 'The survey for this map was turned off. You can keep mapping.';

const FIRST_RETRY_DELAY_MS = 5_000;
const LONGEST_RETRY_DELAY_MS = 60_000;
const DAYS_A_CONVERSATION_IS_KEPT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function nextPart(queue: readonly QueuePoint[]): NextPart | null {
    for (const point of queue) {
        if (point.locationStatus === 'failed') continue;
        if (point.locationStatus === 'pending') return {kind: 'location', point};
        if (point.serverGeneratedId === null) continue;
        if (point.mediaStatus === 'pending') return {kind: 'media', point};

        const answer = point.pendingAnswers[0];
        if (answer) return {kind: 'answer', point, answer};
    }
    return null;
}

export function nextRetryDelay(consecutiveRetries: number): number {
    return Math.min(FIRST_RETRY_DELAY_MS * 2 ** Math.max(consecutiveRetries - 1, 0), LONGEST_RETRY_DELAY_MS);
}

export function decide(part: NextPart, result: ApiResult<SentData>): Decision {
    if (!result.ok && result.kind === 'retry') {
        return {retry: true};
    }

    if (part.kind === 'location') {
        if (result.ok) {
            const data = result.data as {serverGeneratedId: string};
            return {retry: false, effects: [{type: 'location_sent', serverGeneratedId: data.serverGeneratedId}]};
        }
        return {
            retry: false,
            effects: [
                {type: 'location_failed', code: result.code},
                {type: 'end_conversation_of_point', event: 'point_rejected'},
            ],
        };
    }

    if (part.kind === 'media') {
        if (result.ok) {
            const data = result.data as {mediaServerId: string | null};
            return {retry: false, effects: [{type: 'media_sent', mediaServerId: data.mediaServerId}]};
        }
        return {retry: false, effects: [{type: 'media_failed', code: result.code}]};
    }

    if (result.ok) {
        return {retry: false, effects: [{type: 'answer_sent'}]};
    }

    if (result.code === SURVEY_CLOSED) {
        return {
            retry: false,
            effects: [
                {type: 'answer_failed', code: result.code},
                {type: 'end_conversation_of_point', event: 'survey_closed'},
                {type: 'turn_off_map_bot'},
                {type: 'tell_survey_turned_off'},
            ],
        };
    }

    return {retry: false, effects: [{type: 'answer_failed', code: result.code}]};
}

function isoTime(moment: number): string {
    return new Date(moment).toISOString();
}

function send(part: NextPart): Promise<ApiResult<SentData>> {
    const {point} = part;

    if (part.kind === 'location') {
        return createPoint({
            map_id: point.mapId,
            latitude: point.latitude,
            longitude: point.longitude,
            time: isoTime(point.createdAt),
        });
    }

    const serverGeneratedId = point.serverGeneratedId as string;

    if (part.kind === 'media') {
        return uploadMedia(serverGeneratedId, point.mediaFileName ?? '', isoTime(point.mediaCapturedAt ?? point.createdAt));
    }

    return addSurveyAnswer(serverGeneratedId, {
        question_id: part.answer.questionId,
        question: part.answer.questionText,
        answer: part.answer.answerText,
        answered_at: isoTime(part.answer.answeredAt),
        option_number: part.answer.optionNumber,
        options: part.answer.options,
    });
}

type AfterCommit = {fileToDelete: string | null; surveyTurnedOff: boolean};

async function applyEffects(db: SQLiteDatabase, part: NextPart, effects: Effect[]): Promise<AfterCommit> {
    const {point} = part;
    const afterCommit: AfterCommit = {fileToDelete: null, surveyTurnedOff: false};

    for (const effect of effects) {
        switch (effect.type) {
            case 'location_sent':
                await markLocationSent(db, point.appGeneratedId, effect.serverGeneratedId);
                break;
            case 'location_failed':
                afterCommit.fileToDelete = await markLocationFailed(db, point.appGeneratedId, effect.code);
                break;
            case 'media_sent':
                afterCommit.fileToDelete = await markMediaSent(db, point.appGeneratedId, effect.mediaServerId);
                break;
            case 'media_failed':
                afterCommit.fileToDelete = await markMediaFailed(db, point.appGeneratedId, effect.code);
                break;
            case 'answer_sent':
                if (part.kind === 'answer') await markAnswerSent(db, part.answer.id);
                break;
            case 'answer_failed':
                if (part.kind === 'answer') await markAnswerFailed(db, part.answer.id, effect.code);
                break;
            case 'end_conversation_of_point':
                await tellConversationAboutItsPoint(db, point.mapId, point.appGeneratedId, {type: effect.event});
                break;
            case 'turn_off_map_bot':
                await turnOffMapBot(db, point.mapId);
                break;
            case 'tell_survey_turned_off':
                afterCommit.surveyTurnedOff = true;
                break;
        }
    }

    return afterCommit;
}

let started = false;
let draining: Promise<void> | null = null;
let drainAgain = false;
let consecutiveRetries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function canSendNow(): boolean {
    return started && AppState.currentState === 'active' && isOnlineNow();
}

function cancelRetryTimer(): void {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
}

function scheduleRetry(): void {
    cancelRetryTimer();
    retryTimer = setTimeout(() => {
        retryTimer = null;
        wakeSync();
    }, nextRetryDelay(consecutiveRetries));
}

function identityOf(part: NextPart): string {
    return part.kind === 'answer'
        ? `answer:${part.answer.id}`
        : `${part.kind}:${part.point.appGeneratedId}`;
}

async function sendUntilEmptyOrRetry(mapsToldSurveyTurnedOff: Set<string>): Promise<void> {
    let previousPart: string | null = null;

    while (canSendNow()) {
        const part = nextPart(await readDb(readQueue));
        if (part === null) {
            consecutiveRetries = 0;
            return;
        }

        if (identityOf(part) === previousPart) {
            console.warn('A part stayed pending after its result was written; sending stops until the next wake', previousPart);
            return;
        }
        previousPart = identityOf(part);

        const decision = decide(part, await send(part));
        if (decision.retry) {
            consecutiveRetries += 1;
            scheduleRetry();
            return;
        }

        consecutiveRetries = 0;
        const afterCommit = await withTransaction((db) => applyEffects(db, part, decision.effects));

        if (afterCommit.fileToDelete) {
            deleteMediaFile(afterCommit.fileToDelete);
        }
        if (afterCommit.surveyTurnedOff && !mapsToldSurveyTurnedOff.has(part.point.mapId)) {
            mapsToldSurveyTurnedOff.add(part.point.mapId);
            Alert.alert('Survey turned off', SURVEY_TURNED_OFF_NOTICE, [{text: 'OK'}]);
        }
    }
}

async function drain(): Promise<void> {
    const mapsToldSurveyTurnedOff = new Set<string>();
    do {
        drainAgain = false;
        await sendUntilEmptyOrRetry(mapsToldSurveyTurnedOff);
    } while (drainAgain && canSendNow());
}

export function wakeSync(): void {
    if (!canSendNow() || retryTimer !== null) {
        return;
    }
    if (draining) {
        drainAgain = true;
        return;
    }
    draining = drain()
        .catch((error: unknown) => console.warn('Sending to the server stopped', error))
        .finally(() => {
            draining = null;
        });
}

function wakeSyncAtOnce(): void {
    cancelRetryTimer();
    consecutiveRetries = 0;
    wakeSync();
}

export async function deleteConversationsOlderThanAMonth(now: number = Date.now()): Promise<void> {
    await withTransaction((db) => deleteExpiredConversations(db, now - DAYS_A_CONVERSATION_IS_KEPT * DAY_MS));
}

export function startSync(): () => void {
    started = true;

    const stopReconnect = onReconnect(wakeSyncAtOnce);
    const appStateSubscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') wakeSyncAtOnce();
    });

    wakeSyncAtOnce();

    return () => {
        started = false;
        cancelRetryTimer();
        stopReconnect();
        appStateSubscription.remove();
    };
}
