import type {SQLiteDatabase} from 'expo-sqlite';

import {INITIAL_CONVERSATION, stepConversation, type ConversationState} from '@/features/bot/conversation';
import {readMapBot} from '@/features/maps/maps-db';

export type ConversationRow = {
    conversation: ConversationState;
    pointAppId: string | null;
};

export type PointEvent = {type: 'survey_closed'} | {type: 'point_rejected'};

const EMPTY_ROW: ConversationRow = {conversation: INITIAL_CONVERSATION, pointAppId: null};

export async function readConversation(db: SQLiteDatabase, mapId: string): Promise<ConversationRow> {
    const row = await db.getFirstAsync<{state_json: string}>('SELECT state_json FROM conversations WHERE map_id = ?', [
        mapId,
    ]);
    return row ? (JSON.parse(row.state_json) as ConversationRow) : EMPTY_ROW;
}

export async function saveConversation(db: SQLiteDatabase, mapId: string, row: ConversationRow): Promise<void> {
    await db.runAsync(
        `INSERT INTO conversations (map_id, state_json) VALUES (?, ?)
         ON CONFLICT (map_id) DO UPDATE SET state_json = excluded.state_json`,
        [mapId, JSON.stringify(row)],
    );
}

export async function tellConversationAboutItsPoint(
    db: SQLiteDatabase,
    mapId: string,
    pointAppId: string,
    event: PointEvent,
): Promise<void> {
    const row = await readConversation(db, mapId);
    if (row.pointAppId !== pointAppId) return;

    const result = stepConversation(row.conversation, event, await readMapBot(db, mapId));

    for (const order of result.orders) {
        if (order.type !== 'finish_point') {
            throw new Error(`The conversation answered ${event.type} with an order it cannot give there: ${order.type}`);
        }
        await db.runAsync('UPDATE points SET finished = 1 WHERE app_generated_id = ?', [pointAppId]);
    }

    await saveConversation(db, mapId, {
        conversation: result.state,
        pointAppId: result.state.hasPoint ? row.pointAppId : null,
    });
}
