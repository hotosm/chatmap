import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {createStorage, type Driver, type ModuleMigrations, type Storage} from '@/storage';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

const MAPS_AND_POINTS: ModuleMigrations[] = [
    {module: 'maps', steps: ['CREATE TABLE maps (id TEXT PRIMARY KEY)']},
    {
        module: 'points',
        steps: [
            'CREATE TABLE points (id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps (id) ON DELETE CASCADE)',
        ],
    },
];

async function storageOf(modules: ModuleMigrations[] = MAPS_AND_POINTS, driver: Driver = openNodeSqliteDriver()) {
    return createStorage(driver, modules);
}

async function countOf(storage: Storage, table: string): Promise<number> {
    const row = await storage.read((db) => db.first<{total: number}>(`SELECT COUNT(*) AS total FROM ${table}`));

    return row?.total ?? 0;
}

function deferred() {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });

    return {released, release};
}

describe('writing and reading', () => {
    it('keeps what a transaction wrote, for the reads that follow', async () => {
        const storage = await storageOf();

        await storage.transaction(async (db) => {
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-2']);
        });

        expect(await storage.read((db) => db.all<{id: string}>('SELECT id FROM maps ORDER BY id'))).toEqual([
            {id: 'map-1'},
            {id: 'map-2'},
        ]);
    });

    it('gives back what the work returns', async () => {
        const storage = await storageOf();

        const changes = await storage.transaction(async (db) => {
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            return (await db.run('DELETE FROM maps WHERE id = ?', ['map-1'])).changes;
        });

        expect(changes).toBe(1);
    });

    it('reads the first row, or nothing when there is none', async () => {
        const storage = await storageOf();
        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));

        expect(await storage.read((db) => db.first('SELECT id FROM maps WHERE id = ?', ['map-1']))).toEqual({id: 'map-1'});
        expect(await storage.read((db) => db.first('SELECT id FROM maps WHERE id = ?', ['other']))).toBeNull();
    });

    it('does not give a read the way to write', async () => {
        const storage = await storageOf();

        const methods = await storage.read(async (db) => Object.keys(db).sort());

        expect(methods).toEqual(['all', 'first']);
    });
});

describe('a transaction that fails', () => {
    it('leaves nothing of what it wrote and raises the same error', async () => {
        const storage = await storageOf();
        const failure = new Error('the work failed');

        await expect(
            storage.transaction(async (db) => {
                await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
                throw failure;
            }),
        ).rejects.toBe(failure);

        expect(await countOf(storage, 'maps')).toBe(0);
    });

    it('leaves nothing when one of its statements is rejected by the database', async () => {
        const storage = await storageOf();

        await expect(
            storage.transaction(async (db) => {
                await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
                await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            }),
        ).rejects.toThrow(/UNIQUE/);

        expect(await countOf(storage, 'maps')).toBe(0);
    });

    it('does not stop the transactions that come after it', async () => {
        const storage = await storageOf();

        await storage.transaction(async () => {
            throw new Error('the work failed');
        }).catch(() => undefined);
        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));

        expect(await countOf(storage, 'maps')).toBe(1);
    });
});

describe('one thing at a time', () => {
    it('runs two transactions started together one after the other', async () => {
        const storage = await storageOf();
        const events: string[] = [];
        const gate = deferred();

        const first = storage.transaction(async (db) => {
            events.push('first starts');
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            await gate.released;
            events.push('first ends');
        });
        const second = storage.transaction(async (db) => {
            events.push('second starts');
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-2']);
            events.push('second ends');
        });

        await new Promise((resolve) => setTimeout(resolve, 10));
        events.push('gate opens');
        gate.release();
        await Promise.all([first, second]);

        expect(events).toEqual(['first starts', 'gate opens', 'first ends', 'second starts', 'second ends']);
    });

    it('makes a read started in the middle of a transaction wait for it to end', async () => {
        const storage = await storageOf();
        const gate = deferred();

        const writing = storage.transaction(async (db) => {
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            await gate.released;
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-2']);
        });
        const reading = countOf(storage, 'maps');

        await new Promise((resolve) => setTimeout(resolve, 10));
        gate.release();

        expect(await reading).toBe(2);
        await writing;
    });

    it('refuses what is done with a transaction after it ended, and changes nothing', async () => {
        const storage = await storageOf();
        let leaked: Parameters<Parameters<Storage['transaction']>[0]>[0] | null = null;

        await storage.transaction(async (db) => {
            leaked = db;
        });

        await expect(leaked!.run('INSERT INTO maps (id) VALUES (?)', ['map-1'])).rejects.toThrow(/ended/);
        expect(await countOf(storage, 'maps')).toBe(0);
    });
});

describe('foreign keys', () => {
    it('delete what depends on a row that is deleted', async () => {
        const storage = await storageOf();
        await storage.transaction(async (db) => {
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            await db.run('INSERT INTO points (id, map_id) VALUES (?, ?)', ['point-1', 'map-1']);
        });

        await storage.transaction((db) => db.run('DELETE FROM maps WHERE id = ?', ['map-1']));

        expect(await countOf(storage, 'points')).toBe(0);
    });

    it('refuse a row that depends on one that does not exist', async () => {
        const storage = await storageOf();

        await expect(
            storage.transaction((db) => db.run('INSERT INTO points (id, map_id) VALUES (?, ?)', ['point-1', 'missing'])),
        ).rejects.toThrow(/FOREIGN KEY/);
    });

    it('are required: opening fails when the database cannot turn them on', async () => {
        const driver = openNodeSqliteDriver();
        const withoutForeignKeys: Driver = {
            ...driver,
            exec: async (sql) => (sql.includes('foreign_keys') ? undefined : driver.exec(sql)),
        };

        await expect(createStorage(withoutForeignKeys, MAPS_AND_POINTS)).rejects.toThrow(/foreign keys/i);
    });
});

describe('the migrations', () => {
    let directory: string;

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'storage-'));
    });

    afterEach(() => {
        rmSync(directory, {recursive: true, force: true});
    });

    it('run in the order of the modules, and the steps of each module in its order', async () => {
        const storage = await storageOf([
            {module: 'maps', steps: ['CREATE TABLE maps (id TEXT PRIMARY KEY)', 'ALTER TABLE maps ADD COLUMN name TEXT']},
            {module: 'points', steps: ['CREATE TABLE points (id TEXT PRIMARY KEY, map_id TEXT REFERENCES maps (id))']},
        ]);

        await storage.transaction((db) => db.run('INSERT INTO maps (id, name) VALUES (?, ?)', ['map-1', 'Trees']));

        expect(await countOf(storage, 'maps')).toBe(1);
    });

    it('run only once: opening the same file again runs only the steps that were added', async () => {
        const path = join(directory, 'chatmap.db');
        const first = await storageOf(MAPS_AND_POINTS, openNodeSqliteDriver(path));
        await first.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));
        await first.close();

        const second = await storageOf(
            [
                {module: 'maps', steps: [...MAPS_AND_POINTS[0].steps, 'ALTER TABLE maps ADD COLUMN name TEXT']},
                MAPS_AND_POINTS[1],
            ],
            openNodeSqliteDriver(path),
        );

        expect(await second.read((db) => db.all('SELECT id, name FROM maps'))).toEqual([{id: 'map-1', name: null}]);
    });

    it('let a module add steps without touching the others', async () => {
        const path = join(directory, 'chatmap.db');
        const first = await storageOf(MAPS_AND_POINTS, openNodeSqliteDriver(path));
        await first.close();

        const second = await storageOf(
            [MAPS_AND_POINTS[0], {module: 'points', steps: [...MAPS_AND_POINTS[1].steps, 'ALTER TABLE points ADD COLUMN note TEXT']}],
            openNodeSqliteDriver(path),
        );

        expect(await second.read((db) => db.all('SELECT note FROM points'))).toEqual([]);
    });

    it('undo a step that fails, keep the ones before it, and say which one failed', async () => {
        const path = join(directory, 'chatmap.db');
        const broken: ModuleMigrations[] = [
            {
                module: 'maps',
                steps: [
                    'CREATE TABLE maps (id TEXT PRIMARY KEY)',
                    'CREATE TABLE half_done (id TEXT); INSERT INTO nowhere VALUES (1)',
                ],
            },
        ];

        await expect(createStorage(openNodeSqliteDriver(path), broken)).rejects.toThrow(/Step 2 .* maps/);

        const repaired = await storageOf(
            [{module: 'maps', steps: [broken[0].steps[0], 'CREATE TABLE half_done (id TEXT)']}],
            openNodeSqliteDriver(path),
        );

        expect(await countOf(repaired, 'half_done')).toBe(0);
    });
});

describe('telling that something was committed', () => {
    it('calls the listeners once for each transaction that was committed', async () => {
        const storage = await storageOf();
        const listener = jest.fn();
        storage.onCommit(listener);

        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));
        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-2']));

        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('calls them after the data can be read', async () => {
        const storage = await storageOf();
        const seen: number[] = [];
        storage.onCommit(() => {
            void countOf(storage, 'maps').then((total) => seen.push(total));
        });

        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));
        await countOf(storage, 'maps');

        expect(seen).toEqual([1]);
    });

    it('does not call them for a transaction that failed, nor for a read', async () => {
        const storage = await storageOf();
        const listener = jest.fn();
        storage.onCommit(listener);

        await storage.transaction(async () => {
            throw new Error('the work failed');
        }).catch(() => undefined);
        await countOf(storage, 'maps');

        expect(listener).not.toHaveBeenCalled();
    });

    it('stops calling a listener that was removed', async () => {
        const storage = await storageOf();
        const listener = jest.fn();
        const remove = storage.onCommit(listener);

        remove();
        await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));

        expect(listener).not.toHaveBeenCalled();
    });

    it('does not make a transaction fail because a listener failed', async () => {
        jest.useFakeTimers();

        try {
            const storage = await storageOf();
            const others = jest.fn();
            storage.onCommit(() => {
                throw new Error('the listener failed');
            });
            storage.onCommit(others);

            await storage.transaction((db) => db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']));

            expect(others).toHaveBeenCalledTimes(1);
            expect(() => jest.runAllTimers()).toThrow('the listener failed');
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('closing', () => {
    it('waits for what is running, and then nothing more can be done', async () => {
        const storage = await storageOf();
        const gate = deferred();

        const writing = storage.transaction(async (db) => {
            await db.run('INSERT INTO maps (id) VALUES (?)', ['map-1']);
            await gate.released;
        });
        const closing = storage.close();
        gate.release();

        await writing;
        await closing;
        await expect(storage.read((db) => db.all('SELECT id FROM maps'))).rejects.toThrow();
    });
});
