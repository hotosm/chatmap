import type {Bot, MediaKind} from '@/conversation';

export type Result<T> =
    | {kind: 'data'; data: T}
    | {kind: 'rejected'; reason: string}
    | {kind: 'failure'}
    | {kind: 'unexpected'; detail: string};

export type HttpResponse = {status: number; json(): Promise<unknown>};

export type Fetch = (
    url: string,
    init: {
        method: 'GET' | 'POST' | 'DELETE';
        headers: Record<string, string>;
        body: string | FormData | undefined;
        signal: AbortSignal;
    },
) => Promise<HttpResponse>;

export type ApiDependencies = {
    baseUrl: string;
    secret: () => Promise<string>;
    fetch: Fetch;
    uploadFetch: Fetch;
    openFile: (uri: string) => Blob | null;
    reachability: (answered: boolean) => void;
};

export type JoinedMap = {created: boolean; map_id: string; map_name: string};

export type ContributedMap = {map_id: string; map_name: string | null; nickname: string; bot: Bot | null};

export type NewPoint = {
    map_id: string;
    latitude: number;
    longitude: number;
    time: string;
    message: string | null;
};

export type NewAnswer = {
    question_id: string;
    question: string;
    answer: string;
    answered_at: string | null;
    option_number: number | null;
    options: string[] | null;
};

export type ServerPoint = {
    server_id: string;
    time: number;
    latitude: number;
    longitude: number;
    media: {id: string; kind: MediaKind} | null;
    answers: {
        question: string;
        answer: string;
        option_number: number | null;
        options: string[] | null;
    }[];
};

export type HistoryPage = {points: ServerPoint[]; next: string | null};

export type ApiClient = {
    health(): Promise<boolean>;
    join(invitation: {token: string; nickname: string}): Promise<Result<JoinedMap>>;
    maps(): Promise<Result<ContributedMap[]>>;
    createPoint(point: NewPoint): Promise<Result<{id: string; created: boolean}>>;
    attachMedia(pointId: string, media: {file: string; captured_at: string}): Promise<Result<null>>;
    answer(pointId: string, answer: NewAnswer): Promise<Result<null>>;
    deleteAnswers(pointId: string): Promise<Result<null>>;
    history(mapId: string, cursor: string | null): Promise<Result<HistoryPage>>;
    mediaSource(mediaId: string): Promise<{uri: string; headers: Record<string, string>}>;
};
