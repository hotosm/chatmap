// The survey of each map as the last refresh brought it, and, for each point, the questions it had
// when its location was shared, the step it reached, and its answers, each with the time the user
// gave it, as the phone's clock says, and, for a single choice question, the number of the option chosen.
// The step is kept for every point, with a survey or not: 'located' while the user can still attach the
// media or go on without it, 'answering' while the questions are asked, and 'done'. A point queued before
// this migration is done: its media step was only kept in memory
export const addSurvey = `
    ALTER TABLE maps ADD COLUMN survey TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE queue ADD COLUMN survey TEXT;
    ALTER TABLE queue ADD COLUMN step TEXT NOT NULL DEFAULT 'done'
        CHECK (step IN ('located', 'answering', 'done'));
    CREATE TABLE answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        queue_id INTEGER NOT NULL REFERENCES queue (id) ON DELETE CASCADE,
        question_id TEXT NOT NULL,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        answered_at TEXT,
        option_number INTEGER,
        state TEXT NOT NULL DEFAULT 'waiting'
            CHECK (state IN ('waiting', 'uploaded', 'rejected')),
        rejection TEXT,
        UNIQUE (queue_id, question_id)
    );
    CREATE INDEX answers_by_queue ON answers (queue_id);
`;
