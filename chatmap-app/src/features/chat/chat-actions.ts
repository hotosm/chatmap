import * as Crypto from 'expo-crypto';
import type {SQLiteDatabase} from 'expo-sqlite';

import {
    stepConversation,
    type ConversationInput,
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

function userPayload(input: ChatInput, result: StepResult): MessagePayload | null {
    if (result.bubble === 'none') return null;

    const recorded = result.orders.find((order) => order.type === 'record_answer');
    const notSaved = result.bubble === 'not_saved';

    switch (input.type) {
        case 'text':
            return recorded
                ? {kind: 'answer', text: input.text, questionId: recorded.question_id}
                : {kind: 'text', text: input.text};
        case 'choose_option':
            return recorded ? {kind: 'answer', text: recorded.answer, questionId: recorded.question_id} : null;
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

async function recordStep(
    db: SQLiteDatabase,
    mapId: string,
    input: ChatInput,
    mediaFileName: string | null,
): Promise<boolean> {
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

    const userMessage = userPayload(input, result);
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

    return mediaAttached;
}

export async function sendChatInput(mapId: string, input: ChatInput): Promise<void> {
    const mediaFileName = input.type === 'media' ? await adoptCapture(input.captureUri, input.media) : null;
    let mediaAttached = false;

    try {
        mediaAttached = await withTransaction((db) => recordStep(db, mapId, input, mediaFileName));
    } finally {
        if (mediaFileName !== null && !mediaAttached) {
            deleteMediaFile(mediaFileName);
        }
    }

    wakeSync();
}
