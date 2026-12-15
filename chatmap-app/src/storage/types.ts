export type Value = string | number | null | Uint8Array;

export type Driver = {
    exec(sql: string): Promise<void>;
    run(sql: string, params: Value[]): Promise<{changes: number}>;
    all(sql: string, params: Value[]): Promise<Record<string, unknown>[]>;
    close(): Promise<void>;
};

export type ReadConnection = {
    all<T>(sql: string, params?: Value[]): Promise<T[]>;
    first<T>(sql: string, params?: Value[]): Promise<T | null>;
};

export type WriteConnection = ReadConnection & {
    run(sql: string, params?: Value[]): Promise<{changes: number}>;
};

export type ModuleMigrations = {module: string; steps: string[]};

export type Storage = {
    transaction<T>(work: (db: WriteConnection) => Promise<T>): Promise<T>;
    read<T>(work: (db: ReadConnection) => Promise<T>): Promise<T>;
    onCommit(listener: () => void): () => void;
    close(): Promise<void>;
};
