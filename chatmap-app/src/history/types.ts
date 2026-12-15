import type {ApiClient, ServerPoint} from '@/api';

export type HistoryApi = Pick<ApiClient, 'history'>;

export type HistoryState = {
    points: ServerPoint[];
    status: 'ready' | 'loading_more' | 'failed' | 'forbidden';
    has_more: boolean;
};

export type HistoryOptions = {
    api: HistoryApi;
    isOnline: () => boolean;
    onForbidden?: (mapId: string) => void;
    log?: (message: string, detail: unknown) => void;
};

export type History = {
    first(mapId: string): Promise<void>;
    more(mapId: string): Promise<void>;
    close(mapId: string): void;
    state(mapId: string): HistoryState;
    subscribe(listener: () => void): () => void;
    deliveredOn(mapId: string): void;
    reconnected(): void;
    whenIdle(): Promise<void>;
};
