import type {ModuleMigrations} from '@/storage';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export function outboxModule(laneTable: string, laneColumn: string): ModuleMigrations {
    if (!IDENTIFIER.test(laneTable) || !IDENTIFIER.test(laneColumn)) {
        throw new Error(`The lane owner must be a table and a column name, not ${laneTable}.${laneColumn}`);
    }

    return {
        module: 'outbox',
        steps: [
            `
            CREATE TABLE outbox_lanes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                lane TEXT NOT NULL UNIQUE REFERENCES ${laneTable} (${laneColumn}) ON DELETE CASCADE,
                closed INTEGER NOT NULL DEFAULT 0,
                settled INTEGER NOT NULL DEFAULT 0,
                values_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE TABLE outbox_operations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                lane_id INTEGER NOT NULL REFERENCES outbox_lanes (id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'rejected', 'stuck')),
                reason TEXT,
                ends_lane INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX outbox_operations_by_lane ON outbox_operations (lane_id, id);
            `,
        ],
    };
}
