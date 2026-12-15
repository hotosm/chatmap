import type {ModuleMigrations} from '@/storage';

export function mapsModule(): ModuleMigrations {
    return {
        module: 'maps',
        steps: [
            `
            CREATE TABLE maps (
                map_id TEXT PRIMARY KEY,
                map_name TEXT,
                nickname TEXT NOT NULL,
                position INTEGER NOT NULL,
                configured INTEGER NOT NULL DEFAULT 0,
                bot_json TEXT
            );
            CREATE TABLE maps_refresh (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                refreshed_at INTEGER NOT NULL
            );
            `,
        ],
    };
}
