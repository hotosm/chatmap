import type {ModuleMigrations} from '@/storage';

import {outboxModule} from './outbox';

export function pointsModules(): ModuleMigrations[] {
    return [
        {
            module: 'points',
            steps: [
                `
                CREATE TABLE points (
                    id TEXT PRIMARY KEY,
                    map_id TEXT NOT NULL REFERENCES maps (map_id) ON DELETE CASCADE
                );
                CREATE INDEX points_by_map ON points (map_id);
                `,
            ],
        },
        outboxModule('points', 'id'),
    ];
}
