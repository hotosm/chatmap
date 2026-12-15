import type {ReadConnection, Storage, WriteConnection} from '@/storage';

export type Values = Record<string, unknown>;

export type Operation = {kind: string; payload: unknown};

export type PerformRequest = {
    lane: string;
    operation_id: number;
    kind: string;
    payload: unknown;
    values: Values;
};

export type Outcome =
    | {status: 'done'; values?: Values}
    | {status: 'rejected'; reason: string; ends_lane?: boolean}
    | {status: 'retry'}
    | {status: 'stuck'};

export type RejectedEvent = {lane: string; kind: string; reason: string; ends_lane: boolean};

export type SettledEvent = {lane: string; completed: boolean; values: Values};

export type OperationState = 'waiting' | 'done' | 'rejected' | 'stuck' | 'blocked';

export type OperationView = {
    id: number;
    kind: string;
    payload: unknown;
    state: OperationState;
    reason: string | null;
};

export type LaneView = {operations: OperationView[]; values: Values};

export type OutboxOptions = {
    storage: Storage;
    perform: (request: PerformRequest) => Promise<Outcome> | Outcome;
    isOnline: () => boolean;
    onRejected?: (db: WriteConnection, event: RejectedEvent) => Promise<void>;
    onSettled?: (db: WriteConnection, event: SettledEvent) => Promise<void>;
    log?: (message: string, error: unknown) => void;
};

export type Outbox = {
    add(db: WriteConnection, lane: string, operation: Operation): Promise<void>;
    close(db: WriteConnection, lane: string): Promise<void>;
    retry(db: WriteConnection, lane: string): Promise<void>;
    remove(db: WriteConnection, lane: string): Promise<void>;
    lane(db: ReadConnection, lane: string): Promise<LaneView | null>;
    payloads(db: ReadConnection, kind: string): Promise<unknown[]>;
    wake(): void;
    reconnected(): void;
    whenIdle(): Promise<void>;
};
