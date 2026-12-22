import * as Crypto from 'expo-crypto';
import type {SQLiteDatabase} from 'expo-sqlite';

import {
    stepConversation,
    type ConversationInput,
    type ConversationState,
    type MediaKind,
    type Order,
    type StepResult,
} from '@/features/bot/conversation';
import {readMapBot} from '@/features/maps/maps-db';
import {wakeSync} from '@/features/sync/sync';
import {withTransaction} from '@/lib/db';
import {adoptCapture, deleteMediaFile} from '@/lib/files';

import {insertMessage, type MessagePayload} from './chat-db';
import {readConversation, saveConversation, type ConversationRow} from './conversation-db';

export type ChatInput =
    | {type: 'text'; text: string}
    | {type: 'location'; latitude: number; longitude: number}
    | {type: 'media'; media: MediaKind; captureUri: string; capturedAt: number}
    | {type: 'choose_option'; question_id: string; option_number: number}
    | {type: 'choose_recovery_option'; option_number: number}
    | {type: 'skip_media'};

function toEngineInput(input: ChatInput): ConversationInput {
    switch (input.type) {
        case 'location':
            return {type: 'location'};
        case 'media':
            return {type: 'media', media: input.media};
        default:
            return input;
    }
}

export function numbered(optionNumber: number, label: string): string {
    return `${optionNumber}. ${label}`;
}

function recoveryChoiceText(input: ChatInput, before: ConversationState, after: ConversationState): string | null {
    if (before.step !== 'waiting_recovery' || after.step === 'waiting_recovery' || before.bot === null) return null;

    const optionNumber =
        input.type === 'choose_recovery_option'
            ? input.option_number
            : input.type === 'text'
              ? Number(input.text.trim())
              : null;
    const labels = [before.bot.max_attempts.to_cancel, before.bot.max_attempts.to_restart];
    const label = optionNumber === null ? undefined : labels[optionNumber - 1];

    return label === undefined || optionNumber === null ? null : numbered(optionNumber, label);
}

function userPayload(input: ChatInput, before: ConversationState, result: StepResult): MessagePayload | null {
    const recoveryChoice = recoveryChoiceText(input, before, result.state);
    if (recoveryChoice !== null) return {kind: 'text', text: recoveryChoice};

    if (result.bubble === 'none') return null;

    const recorded = result.orders.find((order) => order.type === 'record_answer');
    const notSaved = result.bubble === 'not_saved';

    switch (input.type) {
        case 'text':
        case 'choose_option':
            if (!recorded) {
                return input.type === 'text' ? {kind: 'text', text: input.text} : null;
            }
            return {
                kind: 'answer',
                text: recorded.option_number === null ? recorded.answer : numbered(recorded.option_number, recorded.answer),
                questionId: recorded.question_id,
            };
        case 'location':
            return {kind: 'location', latitude: input.latitude, longitude: input.longitude, notSaved};
        case 'media':
            return {kind: 'media', media: input.media, notSaved};
        default:
            return null;
    }
}

function botPayload(message: StepResult['botSays'][number]): MessagePayload {
    switch (message.kind) {
        case 'text':
            return {kind: 'text', text: message.text};
        case 'question':
            return {kind: 'question', questionId: message.question_id, prompt: message.prompt, options: message.options};
        case 'recovery':
            return {kind: 'recovery', text: message.text, options: message.options};
    }
}

type StepContext = {
    db: SQLiteDatabase;
    mapId: string;
    input: ChatInput;
    row: ConversationRow;
    pointAppId: string | null;
    newPointAppId: string | null;
    mediaFileName: string | null;
    now: number;
};

async function applyOrder(context: StepContext, order: Order): Promise<boolean> {
    const {db, mapId, input, row, pointAppId, newPointAppId, mediaFileName, now} = context;

    switch (order.type) {
        case 'create_point': {
            if (input.type !== 'location' || newPointAppId === null) {
                throw new Error('The conversation created a point without a location');
            }
            await db.runAsync(
                'INSERT INTO points (app_generated_id, map_id, latitude, longitude, created_at) VALUES (?, ?, ?, ?, ?)',
                [newPointAppId, mapId, input.latitude, input.longitude, now],
            );
            return false;
        }
        case 'attach_media': {
            if (input.type !== 'media' || mediaFileName === null || pointAppId === null) {
                throw new Error('The conversation attached media without a file or a point');
            }
            await db.runAsync(
                `UPDATE points SET media_kind = ?, media_file_name = ?, media_captured_at = ?, media_status = 'pending'
                 WHERE app_generated_id = ?`,
                [input.media, mediaFileName, input.capturedAt, pointAppId],
            );
            return true;
        }
        case 'record_answer': {
            const question = row.conversation.bot?.survey_questions.find((item) => item.id === order.question_id);
            if (!question || pointAppId === null) {
                throw new Error(`The conversation recorded an answer to ${order.question_id} without its question or point`);
            }
            await db.runAsync(
                `INSERT INTO survey_answers
                    (point_app_id, question_id, question_text, answer_text, option_number, options_json, answered_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    pointAppId,
                    question.id,
                    question.prompt,
                    order.answer,
                    order.option_number,
                    question.kind === 'single_choice' ? JSON.stringify(question.options) : null,
                    now,
                ],
            );
            return false;
        }
        case 'finish_point':
            if (pointAppId !== null) {
                await db.runAsync('UPDATE points SET finished = 1 WHERE app_generated_id = ?', [pointAppId]);
            }
            return false;
    }
}

type RecordedStep = {mediaAttached: boolean; ignored: boolean};

export type ChatInputOutcome = {mediaNotAttached: boolean};

async function recordStep(
    db: SQLiteDatabase,
    mapId: string,
    input: ChatInput,
    mediaFileName: string | null,
): Promise<RecordedStep> {
    const row = await readConversation(db, mapId);
    const result = stepConversation(row.conversation, toEngineInput(input), await readMapBot(db, mapId));
    const createsPoint = result.orders.some((order) => order.type === 'create_point');
    const newPointAppId = createsPoint ? Crypto.randomUUID() : null;
    const pointAppId = row.pointAppId ?? newPointAppId;
    const now = Date.now();
    const context: StepContext = {db, mapId, input, row, pointAppId, newPointAppId, mediaFileName, now};

    let mediaAttached = false;
    for (const order of result.orders) {
        mediaAttached = (await applyOrder(context, order)) || mediaAttached;
    }

    const userMessage = userPayload(input, row.conversation, result);
    if (userMessage) {
        await insertMessage(db, {mapId, pointAppId, sender: 'user', payload: userMessage, createdAt: now});
    }
    for (const message of result.botSays) {
        await insertMessage(db, {mapId, pointAppId, sender: 'bot', payload: botPayload(message), createdAt: now});
    }

    await saveConversation(db, mapId, {
        conversation: result.state,
        pointAppId: result.state.hasPoint ? pointAppId : null,
    });

    return {mediaAttached, ignored: result.bubble === 'none' && result.botSays.length === 0};
}

export async function sendChatInput(mapId: string, input: ChatInput): Promise<ChatInputOutcome> {
    const mediaFileName = input.type === 'media' ? await adoptCapture(input.captureUri, input.media) : null;
    let recorded: RecordedStep = {mediaAttached: false, ignored: false};

    try {
        recorded = await withTransaction((db) => recordStep(db, mapId, input, mediaFileName));
    } finally {
        if (mediaFileName !== null && !recorded.mediaAttached) {
            deleteMediaFile(mediaFileName);
        }
    }

    wakeSync();
    return {mediaNotAttached: input.type === 'media' && recorded.ignored};
}
