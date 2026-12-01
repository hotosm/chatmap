import type {Database} from '../storage/schema';
import {SURVEY_CLOSED, type Answer, type AnswerState, type SurveyQuestion} from './model';

type AnswerRow = {
    id: number;
    queue_id: number;
    question_id: string;
    question: string;
    answer: string;
    answered_at: string | null;
    option_number: number | null;
    state: AnswerState;
    rejection: string | null;
};

const ANSWER_COLUMNS = `answers.id, answers.queue_id, answers.question_id, answers.question, answers.answer,
    answers.answered_at, answers.option_number, answers.state, answers.rejection`;

function toAnswer(row: AnswerRow): Answer {
    return {
        id: row.id,
        queueId: row.queue_id,
        questionId: row.question_id,
        question: row.question,
        answer: row.answer,
        answeredAt: row.answered_at,
        optionNumber: row.option_number,
        state: row.state,
        rejection: row.rejection,
    };
}

export async function answersOfMap(db: Database, mapId: string): Promise<Answer[]> {
    const rows = await db.getAllAsync<AnswerRow>(
        `SELECT ${ANSWER_COLUMNS} FROM answers JOIN queue ON queue.id = answers.queue_id
         WHERE queue.map_id = ? ORDER BY answers.id`,
        mapId,
    );

    return rows.map(toAnswer);
}

export async function answersOfItem(db: Database, queueId: number): Promise<Answer[]> {
    const rows = await db.getAllAsync<AnswerRow>(
        `SELECT ${ANSWER_COLUMNS} FROM answers WHERE queue_id = ? ORDER BY id`,
        queueId,
    );

    return rows.map(toAnswer);
}

export async function nextWaitingAnswer(db: Database, queueId: number): Promise<Answer | null> {
    const row = await db.getFirstAsync<AnswerRow>(
        `SELECT ${ANSWER_COLUMNS} FROM answers WHERE queue_id = ? AND state = 'waiting' ORDER BY id LIMIT 1`,
        queueId,
    );

    return row ? toAnswer(row) : null;
}

// A question is answered once: a second tap before the screen catches up is ignored
export async function addAnswer(
    db: Database,
    queueId: number,
    question: SurveyQuestion,
    answer: string,
    answeredAt: string,
    optionNumber: number | null,
): Promise<void> {
    await db.runAsync(
        `INSERT OR IGNORE INTO answers (queue_id, question_id, question, answer, answered_at, option_number)
         VALUES (?, ?, ?, ?, ?, ?)`,
        queueId,
        question.id,
        question.prompt,
        answer,
        answeredAt,
        optionNumber,
    );
}

export async function markAnswerUploaded(db: Database, id: number): Promise<void> {
    await db.runAsync("UPDATE answers SET state = 'uploaded', rejection = NULL WHERE id = ?", id);
}

export async function markAnswerRejected(db: Database, id: number, reason: string): Promise<void> {
    await db.runAsync("UPDATE answers SET state = 'rejected', rejection = ? WHERE id = ?", reason, id);
}

export async function finishSurvey(db: Database, queueId: number): Promise<void> {
    await db.runAsync("UPDATE queue SET step = 'done' WHERE id = ?", queueId);
}

/**
 * The server ignored an answer because the bot of its map was turned off or no longer works on the
 * app. The surveys in progress on that map end, so the user can keep mapping, and the map stops
 * asking until a refresh brings a survey again. A point still at its location keeps its media step
 * without questions: the media can still be attached or skipped, and then it is done.
 */
export async function closeSurvey(db: Database, mapId: string, answerId: number): Promise<void> {
    await db.withExclusiveTransactionAsync(async (txn) => {
        await markAnswerRejected(txn, answerId, SURVEY_CLOSED);
        await txn.runAsync("UPDATE queue SET step = 'done' WHERE map_id = ? AND step = 'answering'", mapId);
        await txn.runAsync("UPDATE queue SET survey = NULL WHERE map_id = ? AND step = 'located'", mapId);
        await txn.runAsync("UPDATE maps SET survey = '[]' WHERE map_id = ?", mapId);
    });
}
