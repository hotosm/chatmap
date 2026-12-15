import {DatabaseSync} from 'node:sqlite';

import type {Driver} from '@/storage';

export function openNodeSqliteDriver(path: string = ':memory:'): Driver {
    const database = new DatabaseSync(path, {enableForeignKeyConstraints: false});

    return {
        async exec(sql) {
            database.exec(sql);
        },
        async run(sql, params) {
            const result = database.prepare(sql).run(...params);

            return {changes: Number(result.changes)};
        },
        async all(sql, params) {
            return database.prepare(sql).all(...params);
        },
        async close() {
            database.close();
        },
    };
}
