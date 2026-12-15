import type {ApiClient} from '@/api';
import type {ReadConnection, Storage, WriteConnection} from '@/storage';

export type PointsApi = Pick<ApiClient, 'createPoint' | 'attachMedia' | 'answer' | 'deleteAnswers'>;

export type MediaFiles = {
    keep(temporaryUri: string): Promise<string>;
    stored(): Promise<string[]>;
    delete(uri: string): Promise<void>;
};

export type PartState =
    | {state: 'waiting'}
    | {state: 'sent'}
    | {state: 'rejected'; reason: string}
    | {state: 'stuck'};

export type PointStatus = {
    point_id: string;
    server_id: string | null;
    location: PartState;
    media: {file: string; state: PartState} | null;
    answers: {question_id: string; state: PartState}[];
};

export type PointsEvent =
    | {kind: 'delivered'; point_id: string; map_id: string; server_id: string}
    | {kind: 'point_rejected'; point_id: string; map_id: string; reason: string}
    | {kind: 'survey_closed'; point_id: string; map_id: string};

export type PointsListener = (db: WriteConnection, event: PointsEvent) => Promise<void>;

export type NewLocation = {
    point_id: string;
    map_id: string;
    latitude: number;
    longitude: number;
    time: string;
};

export type NewMedia = {point_id: string; file: string; captured_at: string};

export type NewAnswer = {
    point_id: string;
    question_id: string;
    question: string;
    answer: string;
    option_number: number | null;
    options: string[] | null;
    answered_at: string | null;
};

export type PointsOptions = {
    storage: Storage;
    api: PointsApi;
    files: MediaFiles;
    isOnline: () => boolean;
    log?: (message: string, error: unknown) => void;
};

export type Points = {
    createPoint(db: WriteConnection, location: NewLocation): Promise<void>;
    attachMedia(db: WriteConnection, media: NewMedia): Promise<void>;
    recordAnswer(db: WriteConnection, answer: NewAnswer): Promise<void>;
    cancelAnswers(db: WriteConnection, pointId: string): Promise<void>;
    finish(db: WriteConnection, pointId: string): Promise<void>;
    retry(db: WriteConnection, pointId: string): Promise<void>;
    remove(db: WriteConnection, pointId: string): Promise<void>;
    statuses(db: ReadConnection, mapId: string): Promise<PointStatus[]>;
    pendingCount(db: ReadConnection, mapId: string): Promise<number>;
    onEvent(listener: PointsListener): () => void;
    sweepMedia(): Promise<void>;
    wake(): void;
    reconnected(): void;
    whenIdle(): Promise<void>;
};
