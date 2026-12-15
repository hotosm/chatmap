import type {ApiClient} from '@/api';
import type {Bot} from '@/conversation';
import type {ReadConnection, Storage, WriteConnection} from '@/storage';

export type MapsApi = Pick<ApiClient, 'maps' | 'join'>;

export type MapItem = {map_id: string; map_name: string | null; nickname: string};

export type Configuration = {ready: false} | {ready: true; bot: Bot | null};

export type RefreshOutcome = 'refreshed' | 'unreachable' | 'unexpected';

export type JoinedMap = {map_id: string; map_name: string};

export type JoinOutcome =
    | {kind: 'joined'; map: JoinedMap}
    | {kind: 'already_member'; map: JoinedMap}
    | {kind: 'invalid_invitation'}
    | {kind: 'removed'}
    | {kind: 'nickname_required'}
    | {kind: 'unreachable'}
    | {kind: 'unexpected'};

export type MapsEvent =
    | {kind: 'removed'; map_id: string; map_name: string | null; discarded: number}
    | {kind: 'bot_gone'; map_id: string};

export type MapsListener = (db: WriteConnection, event: MapsEvent) => Promise<void>;

export type MapsOptions = {
    storage: Storage;
    api: MapsApi;
    now: () => number;
    pendingPoints: (db: ReadConnection, mapId: string) => Promise<number>;
    log?: (message: string, error: unknown) => void;
};

export type Maps = {
    join(token: string, nickname: string): Promise<JoinOutcome>;
    refresh(): Promise<RefreshOutcome>;
    list(db: ReadConnection): Promise<{maps: MapItem[]; refreshed_at: number | null}>;
    configuration(db: ReadConnection, mapId: string): Promise<Configuration | null>;
    forgetBot(db: WriteConnection, mapId: string): Promise<void>;
    onEvent(listener: MapsListener): () => void;
};
