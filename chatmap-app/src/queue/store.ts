import type {Database} from '../storage/schema';
import {parseSurvey, type Answer, type SurveyQuestion} from '../survey/model';
import {answersOfItem, answersOfMap} from '../survey/store';

export type PointState = 'unconfirmed' | 'created' | 'rejected';
export type MediaState = 'waiting' | 'uploaded' | 'rejected';
// What the point has reached, kept on the phone so it is picked up again after leaving the screen or
// closing the app: its location, so the media can still be attached or skipped; the media attached or
// skipped, with questions to answer; or done
export type PointStep = 'located' | 'answering' | 'done';

export type QueueItem = {
    id: number;
    mapId: string;
    capturedAt: string;
    latitude: number;
    longitude: number;
    message: string | null;
    mediaUri: string | null;
    mediaCapturedAt: string | null;
    pointState: PointState;
    mediaState: MediaState | null;
    pointId: string | null;
    rejection: string | null;
    // The questions the map had when the location was shared; null on a map without survey
    survey: SurveyQuestion[] | null;
    step: PointStep;
    answers: Answer[];
};

export type NewPoint = {
    mapId: string;
    capturedAt: string;
    latitude: number;
    longitude: number;
    message: string | null;
    survey: SurveyQuestion[] | null;
};

type QueueRow = {
    id: number;
    map_id: string;
    captured_at: string;
    latitude: number;
    longitude: number;
    message: string | null;
    media_uri: string | null;
    media_captured_at: string | null;
    point_state: PointState;
    media_state: MediaState | null;
    point_id: string | null;
    rejection: string | null;
    survey: string | null;
    step: PointStep;
};

const COLUMNS = `id, map_id, captured_at, latitude, longitude, message, media_uri, media_captured_at,
    point_state, media_state, point_id, rejection, survey, step`;

// Once the media is attached or skipped, a point with questions goes on to them and one without is done
const AFTER_MEDIA = "CASE WHEN survey IS NULL THEN 'done' ELSE 'answering' END";

const WAITING_ANSWER = `EXISTS (SELECT 1 FROM answers WHERE answers.queue_id = queue.id AND answers.state = 'waiting')`;

export const PENDING_WORK = `(point_state = 'unconfirmed'
    OR (point_state = 'created' AND (media_state = 'waiting' OR ${WAITING_ANSWER})))`;

// An item stays until it is done or while an answer was not uploaded, as a rejected one shows its reason
const COMPLETE = `point_state = 'created' AND (media_state IS NULL OR media_state = 'uploaded')
    AND step = 'done'
    AND NOT EXISTS (SELECT 1 FROM answers WHERE answers.queue_id = queue.id AND answers.state != 'uploaded')`;

function toItem(row: QueueRow, answers: Answer[]): QueueItem {
    return {
        id: row.id,
        mapId: row.map_id,
        capturedAt: row.captured_at,
        latitude: row.latitude,
        longitude: row.longitude,
        message: row.message,
        mediaUri: row.media_uri,
        mediaCapturedAt: row.media_captured_at,
        pointState: row.point_state,
        mediaState: row.media_state,
        pointId: row.point_id,
        rejection: row.rejection,
        survey: row.survey === null ? null : parseSurvey(row.survey),
        step: row.step,
        answers,
    };
}

export async function enqueuePoint(db: Database, point: NewPoint): Promise<number> {
    const result = await db.runAsync(
        `INSERT INTO queue (map_id, captured_at, latitude, longitude, message, survey, step)
         VALUES (?, ?, ?, ?, ?, ?, 'located')`,
        point.mapId,
        point.capturedAt,
        point.latitude,
        point.longitude,
        point.message,
        point.survey === null ? null : JSON.stringify(point.survey),
    );

    return result.lastInsertRowId;
}

export async function attachMedia(db: Database, id: number, mediaUri: string, capturedAt: string): Promise<boolean> {
    const result = await db.runAsync(
        `UPDATE queue SET media_uri = ?, media_captured_at = ?, media_state = 'waiting',
            step = CASE WHEN step = 'located' THEN ${AFTER_MEDIA} ELSE step END
         WHERE id = ? AND media_uri IS NULL AND point_state != 'rejected'`,
        mediaUri,
        capturedAt,
        id,
    );

    return result.changes > 0;
}

// The user goes on without media, so the point keeps only its location
export async function skipMedia(db: Database, id: number): Promise<void> {
    await db.runAsync(`UPDATE queue SET step = ${AFTER_MEDIA} WHERE id = ? AND step = 'located'`, id);
}

export async function listForMap(db: Database, mapId: string): Promise<QueueItem[]> {
    const rows = await db.getAllAsync<QueueRow>(
        `SELECT ${COLUMNS} FROM queue WHERE map_id = ? ORDER BY captured_at, id`,
        mapId,
    );
    const answers = await answersOfMap(db, mapId);

    return rows.map((row) => toItem(row, answers.filter((answer) => answer.queueId === row.id)));
}

export async function getItem(db: Database, id: number): Promise<QueueItem | null> {
    const row = await db.getFirstAsync<QueueRow>(`SELECT ${COLUMNS} FROM queue WHERE id = ?`, id);

    return row ? toItem(row, await answersOfItem(db, id)) : null;
}

export async function nextActionable(db: Database): Promise<QueueItem | null> {
    const row = await db.getFirstAsync<QueueRow>(
        `SELECT ${COLUMNS} FROM queue
         WHERE ${PENDING_WORK}
         ORDER BY captured_at, id
         LIMIT 1`,
    );

    return row ? toItem(row, await answersOfItem(db, row.id)) : null;
}

export async function markCreated(db: Database, id: number, pointId: string): Promise<void> {
    await db.runAsync(
        "UPDATE queue SET point_state = 'created', point_id = ?, rejection = NULL WHERE id = ?",
        pointId,
        id,
    );
}

// A rejected point is done: its media and its answers have nowhere to go, and the user can map another point
export async function markPointRejected(db: Database, id: number, reason: string): Promise<void> {
    await db.runAsync(
        "UPDATE queue SET point_state = 'rejected', rejection = ?, step = 'done' WHERE id = ?",
        reason,
        id,
    );
}

export async function markMediaUploaded(db: Database, id: number): Promise<void> {
    await db.runAsync("UPDATE queue SET media_state = 'uploaded' WHERE id = ?", id);
}

export async function markMediaRejected(db: Database, id: number, reason: string): Promise<void> {
    await db.runAsync("UPDATE queue SET media_state = 'rejected', rejection = ? WHERE id = ?", reason, id);
}

export async function deleteItem(db: Database, id: number): Promise<string | null> {
    let mediaUri: string | null = null;

    await db.withExclusiveTransactionAsync(async (txn) => {
        const row = await txn.getFirstAsync<{media_uri: string | null}>('SELECT media_uri FROM queue WHERE id = ?', id);
        await txn.runAsync('DELETE FROM queue WHERE id = ?', id);

        mediaUri = row?.media_uri ?? null;
    });

    return mediaUri;
}

export async function deleteCompleted(db: Database): Promise<string[]> {
    const uris: string[] = [];

    await db.withExclusiveTransactionAsync(async (txn) => {
        const rows = await txn.getAllAsync<{media_uri: string | null}>(`SELECT media_uri FROM queue WHERE ${COMPLETE}`);

        await txn.runAsync(`DELETE FROM queue WHERE ${COMPLETE}`);

        for (const row of rows) {
            if (row.media_uri) {
                uris.push(row.media_uri);
            }
        }
    });

    return uris;
}

export async function referencedMediaUris(db: Database): Promise<string[]> {
    const rows = await db.getAllAsync<{media_uri: string}>('SELECT media_uri FROM queue WHERE media_uri IS NOT NULL');

    return rows.map((row) => row.media_uri);
}
