import type {Action, MediaKind} from '@/conversation';
import type {History} from '@/history';
import type {Maps} from '@/maps';
import type {MediaFiles, Points} from '@/points';
import type {ReadConnection, Storage} from '@/storage';
import type {Connectivity} from '@/connectivity';
import type {Item} from '@/timeline';

export type MappingPoints = Pick<
    Points,
    'createPoint' | 'attachMedia' | 'recordAnswer' | 'cancelAnswers' | 'finish' | 'retry' | 'remove' | 'statuses' | 'onEvent'
>;

export type MappingMaps = Pick<Maps, 'configuration' | 'forgetBot' | 'onEvent'>;

export type MappingHistory = Pick<History, 'first' | 'more' | 'close' | 'state' | 'subscribe' | 'deliveredOn'>;

export type MappingConnectivity = Pick<Connectivity, 'online' | 'subscribe'>;

export type SendInput =
    | {type: 'text'; text: string}
    | {type: 'location'; latitude: number; longitude: number}
    | {type: 'media'; media: MediaKind; file: string}
    | {type: 'choose_option'; question_id: string; option_number: number}
    | {type: 'choose_recovery_option'; option_number: number}
    | {type: 'skip_media'};

export type SendOutcome = 'sent' | 'not_ready';

export type ChatView = {status: 'ready' | 'not_ready' | 'missing'; items: Item[]; allowed: Action[]};

export type MappingOptions = {
    storage: Storage;
    points: MappingPoints;
    maps: MappingMaps;
    history: MappingHistory;
    connectivity: MappingConnectivity;
    files: MediaFiles;
    now: () => number;
    newId: () => string;
    log?: (message: string, error: unknown) => void;
};

export type Mapping = {
    send(mapId: string, input: SendInput): Promise<SendOutcome>;
    view(db: ReadConnection, mapId: string): Promise<ChatView>;
    watch(mapId: string, listener: (view: ChatView) => void): () => void;
    open(mapId: string): Promise<void>;
    loadMore(mapId: string): Promise<void>;
    close(mapId: string): void;
    retry(pointId: string): Promise<void>;
    dismiss(mapId: string, pointId: string): Promise<void>;
    prune(): Promise<void>;
    sweepMedia(): Promise<void>;
};
