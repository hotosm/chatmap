import type {Driver, ModuleMigrations, ReadConnection, Storage, Value, WriteConnection} from './types';

export async function createStorage(driver: Driver, modules: ModuleMigrations[]): Promise<Storage> {
    await driver.exec('PRAGMA journal_mode = WAL');
    await driver.exec('PRAGMA foreign_keys = ON');
    await requireForeignKeys(driver);
    await migrate(driver, modules);

    return storageOver(driver);
}

async function requireForeignKeys(driver: Driver): Promise<void> {
    const [row] = await driver.all('PRAGMA foreign_keys', []);

    if (row?.foreign_keys !== 1) {
        throw new Error('The database could not turn the foreign keys on');
    }
}

async function inTransaction<T>(driver: Driver, work: () => Promise<T>): Promise<T> {
    await driver.exec('BEGIN IMMEDIATE');

    try {
        const result = await work();
        await driver.exec('COMMIT');

        return result;
    } catch (error) {
        await driver.exec('ROLLBACK').catch(() => undefined);
        throw error;
    }
}

async function migrate(driver: Driver, modules: ModuleMigrations[]): Promise<void> {
    await driver.exec(
        'CREATE TABLE IF NOT EXISTS storage_migrations (module TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (module, position))',
    );
    const applied = await driver.all('SELECT module, position FROM storage_migrations', []);
    const appliedKeys = new Set(applied.map((row) => `${String(row.module)}:${String(row.position)}`));

    for (const {module, steps} of modules) {
        for (const [index, step] of steps.entries()) {
            const position = index + 1;

            if (appliedKeys.has(`${module}:${position}`)) {
                continue;
            }

            await inTransaction(driver, async () => {
                await driver.exec(step);
                await driver.run('INSERT INTO storage_migrations (module, position) VALUES (?, ?)', [module, position]);
            }).catch((error: unknown) => {
                const reason = error instanceof Error ? error.message : String(error);

                throw new Error(`Step ${position} of the migrations of ${module} failed: ${reason}`, {cause: error});
            });
        }
    }
}

function readConnectionOver(driver: Driver, isOpen: () => boolean): ReadConnection {
    const requireOpen = () => {
        if (!isOpen()) {
            throw new Error('The transaction already ended');
        }
    };

    return {
        async all<T>(sql: string, params: Value[] = []) {
            requireOpen();

            return (await driver.all(sql, params)) as T[];
        },
        async first<T>(sql: string, params: Value[] = []) {
            requireOpen();
            const [row] = await driver.all(sql, params);

            return (row as T | undefined) ?? null;
        },
    };
}

function writeConnectionOver(driver: Driver, isOpen: () => boolean): WriteConnection {
    return {
        ...readConnectionOver(driver, isOpen),
        async run(sql: string, params: Value[] = []) {
            if (!isOpen()) {
                throw new Error('The transaction already ended');
            }

            return driver.run(sql, params);
        },
    };
}

function storageOver(driver: Driver): Storage {
    let tail: Promise<unknown> = Promise.resolve();
    const listeners = new Set<() => void>();

    function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
        const result = tail.then(job);
        tail = result.catch(() => undefined);

        return result;
    }

    function tellCommitted(): void {
        for (const listener of [...listeners]) {
            try {
                listener();
            } catch (error) {
                setTimeout(() => {
                    throw error;
                }, 0);
            }
        }
    }

    return {
        transaction<T>(work: (db: WriteConnection) => Promise<T>): Promise<T> {
            return oneAtATime(async () => {
                let open = true;
                const db = writeConnectionOver(driver, () => open);

                try {
                    const result = await inTransaction(driver, () => work(db));
                    tellCommitted();

                    return result;
                } finally {
                    open = false;
                }
            });
        },
        read<T>(work: (db: ReadConnection) => Promise<T>): Promise<T> {
            return oneAtATime(async () => {
                let open = true;

                try {
                    return await work(readConnectionOver(driver, () => open));
                } finally {
                    open = false;
                }
            });
        },
        onCommit(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        close() {
            return oneAtATime(() => driver.close());
        },
    };
}
