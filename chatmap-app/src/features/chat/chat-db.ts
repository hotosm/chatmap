import type {SQLiteDatabase} from 'expo-sqlite';

import type {MediaKind} from '@/features/bot/conversation';
import {readMapBot} from '@/features/maps/maps-db';
import type {PartStatus} from '@/features/sync/queue-db';
import type {AppBot} from '@/lib/api';

import {readConversation, type ConversationRow} from './conversation-db';

export type MessagePayload =
    | {kind: 'text'; text: string}
    | {kind: 'answer'; text: string; questionId: string}
    | {kind: 'location'; latitude: number; longitude: number; notSaved: boolean}
    | {kind: 'media'; media: MediaKind; notSaved: boolean}
    | {kind: 'question'; questionId: string; prompt: string; options: string[]}
    | {kind: 'recovery'; text: string; options: string[]};

export type Sender = 'user' | 'bot';

export type ChatRow = {
    id: number;
    sender: Sender;
    payload: MessagePayload;
    createdAt: number;
    pointAppId: string | null;
    locationStatus: PartStatus | null;
    locationError: string | null;
    mediaStatus: PartStatus | null;
    mediaError: string | null;
    mediaFileName: string | null;
    mediaServerId: string | null;
    answerStatus: PartStatus | null;
    answerError: string | null;
    answerOptionNumber: number | null;
};

export type ChatData = {
    mapExists: boolean;
    mapName: string;
    rows: ChatRow[];
    conversation: ConversationRow | null;
    currentBot: AppBot | null;
    hasOlder: boolean;
};

type RawChatRow = {
    id: number;
    sender: Sender;
    payload_json: string;
    created_at: number;
    point_app_id: string | null;
    location_status: PartStatus | null;
    location_error: string | null;
    media_status: PartStatus | null;
    media_error: string | null;
    media_file_name: string | null;
    media_server_id: string | null;
    answer_status: PartStatus | null;
    answer_error: string | null;
    answer_option_number: number | null;
};

const CHAT_ROWS_OF_MAP = `
    SELECT m.id, m.sender, m.payload_json, m.created_at, m.point_app_id,
           p.location_status, p.location_error,
           p.media_status, p.media_error, p.media_file_name, p.media_server_id,
           a.status AS answer_status, a.error_code AS answer_error, a.option_number AS answer_option_number
    FROM chat_messages m
    LEFT JOIN points p ON p.app_generated_id = m.point_app_id
    LEFT JOIN survey_answers a
           ON a.point_app_id = m.point_app_id
          AND a.question_id = json_extract(m.payload_json, '$.questionId')
    WHERE m.map_id = ? AND m.id > ?
    ORDER BY m.id
`;

const LAST_MESSAGE_OF_THE_POINTS_NOT_SHOWN = `
    SELECT MAX(id) AS id
    FROM chat_messages
    WHERE map_id = ?
      AND point_app_id IN (
          SELECT point_app_id
          FROM chat_messages
          WHERE map_id = ? AND point_app_id IS NOT NULL
          GROUP BY point_app_id
          ORDER BY MIN(id) DESC
          LIMIT -1 OFFSET ?
      )
`;

export async function readChat(db: SQLiteDatabase, mapId: string, shownPoints: number): Promise<ChatData> {
    const map = await db.getFirstAsync<{name: string}>('SELECT name FROM maps WHERE id = ?', [mapId]);

    if (!map) {
        return {mapExists: false, mapName: '', rows: [], conversation: null, currentBot: null, hasOlder: false};
    }

    const older = await db.getFirstAsync<{id: number | null}>(LAST_MESSAGE_OF_THE_POINTS_NOT_SHOWN, [
        mapId,
        mapId,
        shownPoints,
    ]);
    const lastHiddenId = older?.id ?? null;
    const rawRows = await db.getAllAsync<RawChatRow>(CHAT_ROWS_OF_MAP, [mapId, lastHiddenId ?? 0]);

    return {
        mapExists: true,
        mapName: map.name,
        rows: rawRows.map((row) => ({
            id: row.id,
            sender: row.sender,
            payload: JSON.parse(row.payload_json) as MessagePayload,
            createdAt: row.created_at,
            pointAppId: row.point_app_id,
            locationStatus: row.location_status,
            locationError: row.location_error,
            mediaStatus: row.media_status,
            mediaError: row.media_error,
            mediaFileName: row.media_file_name,
            mediaServerId: row.media_server_id,
            answerStatus: row.answer_status,
            answerError: row.answer_error,
            answerOptionNumber: row.answer_option_number,
        })),
        conversation: await readConversation(db, mapId),
        currentBot: await readMapBot(db, mapId),
        hasOlder: lastHiddenId !== null,
    };
}

export async function insertMessage(
    db: SQLiteDatabase,
    message: {mapId: string; pointAppId: string | null; sender: Sender; payload: MessagePayload; createdAt: number},
): Promise<void> {
    await db.runAsync(
        'INSERT INTO chat_messages (map_id, point_app_id, sender, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
            message.mapId,
            message.pointAppId,
            message.sender,
            message.payload.kind,
            JSON.stringify(message.payload),
            message.createdAt,
        ],
    );
}
