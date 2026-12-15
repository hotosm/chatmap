import type {ModuleMigrations} from '@/storage';

export function mappingModule(): ModuleMigrations {
    return {
        module: 'mapping',
        steps: [
            `
            CREATE TABLE conversations (
                map_id TEXT PRIMARY KEY REFERENCES maps (map_id) ON DELETE CASCADE,
                state_json TEXT NOT NULL
            );
            CREATE TABLE transcript (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                map_id TEXT NOT NULL REFERENCES maps (map_id) ON DELETE CASCADE,
                at INTEGER NOT NULL,
                kind TEXT NOT NULL,
                point_id TEXT,
                cancelled INTEGER NOT NULL DEFAULT 0,
                entry_json TEXT NOT NULL
            );
            CREATE INDEX transcript_by_map ON transcript (map_id, id);
            CREATE INDEX transcript_by_point ON transcript (point_id);
            CREATE TABLE deliveries (
                point_id TEXT PRIMARY KEY,
                map_id TEXT NOT NULL REFERENCES maps (map_id) ON DELETE CASCADE,
                server_id TEXT NOT NULL,
                delivered_at INTEGER NOT NULL
            );
            CREATE INDEX deliveries_by_map ON deliveries (map_id);
            `,
        ],
    };
}
