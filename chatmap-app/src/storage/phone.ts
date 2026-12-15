import {Directory, File, Paths} from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

import {createStorage} from './storage';
import type {Driver, ModuleMigrations, Storage} from './types';

const DATABASE_NAME = 'chatmap-app.db';
const OLD_DATABASE_FILES = ['chatmap.db', 'chatmap.db-wal', 'chatmap.db-shm'];
const OLD_MEDIA_FOLDER = 'queued-media';

function driverOver(database: SQLite.SQLiteDatabase): Driver {
    return {
        exec: (sql) => database.execAsync(sql),
        async run(sql, params) {
            const result = await database.runAsync(sql, params);

            return {changes: result.changes};
        },
        all: (sql, params) => database.getAllAsync<Record<string, unknown>>(sql, params),
        close: () => database.closeAsync(),
    };
}

function asUri(path: string): string {
    return path.startsWith('file:') ? path : `file://${path}`;
}

function deleteWhatTheOldAppLeft(): void {
    for (const name of OLD_DATABASE_FILES) {
        const file = new File(asUri(`${SQLite.defaultDatabaseDirectory}/${name}`));

        if (file.exists) {
            file.delete();
        }
    }

    const mediaFolder = new Directory(Paths.document, OLD_MEDIA_FOLDER);

    if (mediaFolder.exists) {
        mediaFolder.delete();
    }
}

export async function openPhoneStorage(modules: ModuleMigrations[]): Promise<Storage> {
    deleteWhatTheOldAppLeft();

    const database = await SQLite.openDatabaseAsync(DATABASE_NAME);

    return createStorage(driverOver(database), modules);
}
