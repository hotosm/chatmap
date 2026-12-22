import type {SQLiteDatabase} from 'expo-sqlite';

export type PartStatus = 'pending' | 'sent' | 'failed';

export type QueueAnswer = {
    id: number;
    questionId: string;
    questionText: string;
    answerText: string;
    optionNumber: number | null;
    options: string[] | null;
    answeredAt: number;
};

export type QueuePoint = {
    appGeneratedId: string;
    mapId: string;
    serverGeneratedId: string | null;
    latitude: number;
    longitude: number;
    createdAt: number;
    locationStatus: PartStatus;
    mediaStatus: PartStatus | null;
    mediaFileName: string | null;
    mediaCapturedAt: number | null;
    pendingAnswers: QueueAnswer[];
};

export const POINT_REJECTED = 'point_rejected';

type PointRow = {
    app_generated_id: string;
    map_id: string;
    server_generated_id: string | null;
    latitude: number;
    longitude: number;
    created_at: number;
    location_status: PartStatus;
    media_status: PartStatus | null;
    media_file_name: string | null;
    media_captured_at: number | null;
};

type AnswerRow = {
    id: number;
    point_app_id: string;
    question_id: string;
    question_text: string;
    answer_text: string;
    option_number: number | null;
    options_json: string | null;
    answered_at: number;
};

const HAS_PENDING_ANSWER = `
    EXISTS (
        SELECT 1 FROM survey_answers
        WHERE survey_answers.point_app_id = points.app_generated_id
          AND survey_answers.status = 'pending'
    )
`;

export async function readQueue(db: SQLiteDatabase): Promise<QueuePoint[]> {
    const points = await db.getAllAsync<PointRow>(
        `SELECT app_generated_id, map_id, server_generated_id, latitude, longitude, created_at,
                location_status, media_status, media_file_name, media_captured_at
         FROM points
         WHERE location_status = 'pending' OR media_status = 'pending' OR ${HAS_PENDING_ANSWER}
         ORDER BY created_at, app_generated_id`,
    );
    const answers = await db.getAllAsync<AnswerRow>(
        `SELECT id, point_app_id, question_id, question_text, answer_text, option_number, options_json, answered_at
         FROM survey_answers
         WHERE status = 'pending'
         ORDER BY id`,
    );

    const answersByPoint = new Map<string, QueueAnswer[]>();
    for (const answer of answers) {
        const list = answersByPoint.get(answer.point_app_id) ?? [];
        list.push({
            id: answer.id,
            questionId: answer.question_id,
            questionText: answer.question_text,
            answerText: answer.answer_text,
            optionNumber: answer.option_number,
            options: answer.options_json ? (JSON.parse(answer.options_json) as string[]) : null,
            answeredAt: answer.answered_at,
        });
        answersByPoint.set(answer.point_app_id, list);
    }

    return points.map((point) => ({
        appGeneratedId: point.app_generated_id,
        mapId: point.map_id,
        serverGeneratedId: point.server_generated_id,
        latitude: point.latitude,
        longitude: point.longitude,
        createdAt: point.created_at,
        locationStatus: point.location_status,
        mediaStatus: point.media_status,
        mediaFileName: point.media_file_name,
        mediaCapturedAt: point.media_captured_at,
        pendingAnswers: answersByPoint.get(point.app_generated_id) ?? [],
    }));
}

async function pendingMediaFileName(db: SQLiteDatabase, pointAppId: string): Promise<string | null> {
    const row = await db.getFirstAsync<{media_file_name: string | null}>(
        "SELECT media_file_name FROM points WHERE app_generated_id = ? AND media_status = 'pending'",
        [pointAppId],
    );
    return row?.media_file_name ?? null;
}

export async function markLocationSent(db: SQLiteDatabase, pointAppId: string, serverGeneratedId: string) {
    await db.runAsync(
        `UPDATE points SET location_status = 'sent', location_error = NULL, server_generated_id = ?
         WHERE app_generated_id = ? AND location_status = 'pending'`,
        [serverGeneratedId, pointAppId],
    );
}

export async function markLocationFailed(db: SQLiteDatabase, pointAppId: string, code: string): Promise<string | null> {
    const fileName = await pendingMediaFileName(db, pointAppId);

    const location = await db.runAsync(
        `UPDATE points SET location_status = 'failed', location_error = ?
         WHERE app_generated_id = ? AND location_status = 'pending'`,
        [code, pointAppId],
    );
    if (location.changes === 0) return null;

    await db.runAsync(
        `UPDATE points SET media_status = 'failed', media_error = ?, media_file_name = NULL
         WHERE app_generated_id = ? AND media_status = 'pending'`,
        [POINT_REJECTED, pointAppId],
    );
    await db.runAsync(
        `UPDATE survey_answers SET status = 'failed', error_code = ?
         WHERE point_app_id = ? AND status = 'pending'`,
        [POINT_REJECTED, pointAppId],
    );

    return fileName;
}

export async function markMediaSent(
    db: SQLiteDatabase,
    pointAppId: string,
    mediaServerId: string | null,
): Promise<string | null> {
    const fileName = await pendingMediaFileName(db, pointAppId);
    const media = await db.runAsync(
        `UPDATE points SET media_status = 'sent', media_error = NULL, media_server_id = ?, media_file_name = NULL
         WHERE app_generated_id = ? AND media_status = 'pending'`,
        [mediaServerId, pointAppId],
    );
    return media.changes === 0 ? null : fileName;
}

export async function markMediaFailed(db: SQLiteDatabase, pointAppId: string, code: string): Promise<string | null> {
    const fileName = await pendingMediaFileName(db, pointAppId);
    const media = await db.runAsync(
        `UPDATE points SET media_status = 'failed', media_error = ?, media_file_name = NULL
         WHERE app_generated_id = ? AND media_status = 'pending'`,
        [code, pointAppId],
    );
    return media.changes === 0 ? null : fileName;
}

export async function markAnswerSent(db: SQLiteDatabase, answerId: number): Promise<void> {
    await db.runAsync(
        "UPDATE survey_answers SET status = 'sent', error_code = NULL WHERE id = ? AND status = 'pending'",
        [answerId],
    );
}

export async function markAnswerFailed(db: SQLiteDatabase, answerId: number, code: string): Promise<void> {
    await db.runAsync("UPDATE survey_answers SET status = 'failed', error_code = ? WHERE id = ? AND status = 'pending'", [
        code,
        answerId,
    ]);
}

export async function deleteExpiredConversations(db: SQLiteDatabase, cutoff: number): Promise<void> {
    await db.runAsync(
        `DELETE FROM points
         WHERE created_at < ?
           AND (
               location_status = 'failed'
               OR (
                   finished = 1
                   AND location_status = 'sent'
                   AND (media_status IS NULL OR media_status <> 'pending')
                   AND NOT ${HAS_PENDING_ANSWER}
               )
           )`,
        [cutoff],
    );
    await db.runAsync('DELETE FROM chat_messages WHERE point_app_id IS NULL AND created_at < ?', [cutoff]);
}
