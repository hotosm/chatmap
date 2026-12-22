import {queryOptions, type QueryKey} from '@tanstack/react-query';
import {Directory, File, Paths} from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

import {MIGRATIONS} from './migrations';
import {queryClient, queryKeys} from './query';

const DATABASE_NAME = 'chatmap-app-db';
const EARLIER_APP_DATABASE_NAMES = ['chatmap.db', 'chatmap-app.db'];
const SQLITE_COMPANION_SUFFIXES = ['', '-wal', '-shm'];
const EARLIER_APP_MEDIA_FOLDER = 'queued-media';

let database: SQLite.SQLiteDatabase | null = null;
let opening: Promise<void> | null = null;
let queueTail: Promise<unknown> = Promise.resolve();

function asFileUri(path: string): string {
    return path.startsWith('file:') ? path : `file://${path}`;
}

function deleteWhatEarlierAppsLeft(): void {
    for (const name of EARLIER_APP_DATABASE_NAMES) {
        for (const suffix of SQLITE_COMPANION_SUFFIXES) {
            const file = new File(asFileUri(`${SQLite.defaultDatabaseDirectory}/${name}${suffix}`));
            if (file.exists) {
                file.delete();
            }
        }
    }

    const mediaFolder = new Directory(Paths.document, EARLIER_APP_MEDIA_FOLDER);
    if (mediaFolder.exists) {
        mediaFolder.delete();
    }
}

async function requireForeignKeys(db: SQLite.SQLiteDatabase): Promise<void> {
    const row = await db.getFirstAsync<{foreign_keys: number}>('PRAGMA foreign_keys');
    if (row?.foreign_keys !== 1) {
        throw new Error('The local database could not turn its foreign keys on');
    }
}

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
    const row = await db.getFirstAsync<{user_version: number}>('PRAGMA user_version');
    const currentVersion = row?.user_version ?? 0;

    for (let version = currentVersion + 1; version <= MIGRATIONS.length; version++) {
        const sql = MIGRATIONS[version - 1];
        await db.withTransactionAsync(async () => {
            await db.execAsync(sql);
            await db.execAsync(`PRAGMA user_version = ${version}`);
        });
    }
}

export function initDb(): Promise<void> {
    opening ??= (async () => {
        deleteWhatEarlierAppsLeft();

        const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
        await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
        await requireForeignKeys(db);
        await migrate(db);

        database = db;
    })().catch((error: unknown) => {
        opening = null;
        throw error;
    });

    return opening;
}

function openDatabase(): SQLite.SQLiteDatabase {
    if (!database) {
        throw new Error('The local database is not open yet. Call initDb() when the app starts.');
    }
    return database;
}

function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
    const result = queueTail.then(job);
    queueTail = result.catch(() => undefined);
    return result;
}

export function readDb<T>(read: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
    return oneAtATime(() => read(openDatabase()));
}

export async function withTransaction<T>(work: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
    const result = await oneAtATime(async () => {
        const db = openDatabase();
        let value!: T;
        await db.withTransactionAsync(async () => {
            value = await work(db);
        });
        return value;
    });

    void queryClient.invalidateQueries({queryKey: queryKeys.local});
    return result;
}

export function localQueryOptions<T, K extends QueryKey>(
    queryKey: K,
    read: (db: SQLite.SQLiteDatabase) => Promise<T>,
) {
    return queryOptions({
        queryKey,
        queryFn: () => readDb(read),
        networkMode: 'always',
        staleTime: Infinity,
        retry: false,
    });
}
