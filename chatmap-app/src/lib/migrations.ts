export const MIGRATIONS: readonly string[] = [
    `
    CREATE TABLE maps (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        nickname TEXT NOT NULL,
        bot_json TEXT,
        updated_at INTEGER NOT NULL
    );

    CREATE TABLE conversations (
        map_id TEXT PRIMARY KEY REFERENCES maps(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL
    );

    CREATE TABLE points (
        app_generated_id TEXT PRIMARY KEY,
        map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
        server_generated_id TEXT,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        created_at INTEGER NOT NULL,
        finished INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1)),
        location_status TEXT NOT NULL DEFAULT 'pending' CHECK (location_status IN ('pending', 'sent', 'failed')),
        location_error TEXT,
        media_kind TEXT CHECK (media_kind IN ('photo', 'video', 'audio')),
        media_file_name TEXT,
        media_captured_at INTEGER,
        media_status TEXT CHECK (media_status IN ('pending', 'sent', 'failed')),
        media_error TEXT,
        media_server_id TEXT,
        CHECK ((media_kind IS NULL) = (media_status IS NULL))
    );

    CREATE TABLE survey_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        point_app_id TEXT NOT NULL REFERENCES points(app_generated_id) ON DELETE CASCADE,
        question_id TEXT NOT NULL,
        question_text TEXT NOT NULL,
        answer_text TEXT NOT NULL,
        option_number INTEGER,
        options_json TEXT,
        answered_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
        error_code TEXT,
        UNIQUE (point_app_id, question_id)
    );

    CREATE TABLE chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
        point_app_id TEXT REFERENCES points(app_generated_id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK (sender IN ('user', 'bot')),
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );

    CREATE INDEX idx_points_map ON points (map_id, created_at);
    CREATE INDEX idx_chat_messages_map ON chat_messages (map_id, id);
    CREATE INDEX idx_chat_messages_point ON chat_messages (point_app_id);
    `,
];
