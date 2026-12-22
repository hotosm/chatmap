import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {fetch as expoFetch} from 'expo/fetch';
import createClient from 'openapi-fetch';

import {mediaFile} from './files';
import type {components, paths} from './schema';

export type AppBot = components['schemas']['AppBot'];
export type AppBotQuestion = components['schemas']['AppBotQuestion'];
export type HistoryPoint = components['schemas']['HistoryPointResponse'];
export type HistoryPage = components['schemas']['HistoryResponse'];
export type AddSurveyAnswerRequest = components['schemas']['AddSurveyAnswerRequest'];
export type CreatePointRequest = components['schemas']['CreatePointRequest'];

export type ContributorMap = {
    id: string;
    name: string;
    nickname: string;
    bot: AppBot | null;
};

export type JoinedMap = {
    mapId: string;
    mapName: string;
    alreadyJoined: boolean;
};

export type ApiResult<T> =
    | {ok: true; data: T}
    | {ok: false; kind: 'retry'}
    | {ok: false; kind: 'failed'; code: string};

type ServerAnswer = {status: number; body: unknown};

type OpenApiCallResult = {data?: unknown; error?: unknown; response: Response};

const SECRET_STORAGE_KEY = 'contributor-secret';
const SECRET_BYTES = 32;
const HEALTH_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 20_000;
const FILE_TIMEOUT_MS = 120_000;
const MALFORMED_RESPONSE = 'malformed_response';

let cachedSecretPromise: Promise<string> | null = null;
let serverAnsweredListener: (() => void) | null = null;
let client: ReturnType<typeof createClient<paths>> | null = null;

export function setServerAnsweredListener(listener: (() => void) | null): void {
    serverAnsweredListener = listener;
}

export function getApiUrl(): string {
    const raw = process.env.EXPO_PUBLIC_API_URL?.trim();

    if (!raw) {
        throw new Error('EXPO_PUBLIC_API_URL is not set. Copy .env.example to .env.local and set the server address.');
    }

    return raw.replace(/\/+$/, '');
}

function apiClient() {
    client ??= createClient<paths>({
        baseUrl: getApiUrl(),
        fetch: (request) => globalThis.fetch(request),
    });
    return client;
}

function bytesToBase64Url(bytes: Uint8Array): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let output = '';

    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
        const chunk = (b0 << 16) | (b1 << 8) | b2;

        output += alphabet[(chunk >> 18) & 0x3f];
        output += alphabet[(chunk >> 12) & 0x3f];
        if (i + 1 < bytes.length) output += alphabet[(chunk >> 6) & 0x3f];
        if (i + 2 < bytes.length) output += alphabet[chunk & 0x3f];
    }

    return output;
}

export function getContributorSecret(): Promise<string> {
    cachedSecretPromise ??= (async () => {
        const existing = await SecureStore.getItemAsync(SECRET_STORAGE_KEY);
        if (existing) return existing;

        const secret = bytesToBase64Url(await Crypto.getRandomBytesAsync(SECRET_BYTES));
        await SecureStore.setItemAsync(SECRET_STORAGE_KEY, secret);
        return secret;
    })().catch((error) => {
        cachedSecretPromise = null;
        throw error;
    });

    return cachedSecretPromise;
}

export function resetSecretCacheForTests(): void {
    cachedSecretPromise = null;
    client = null;
}

async function contributorHeaders(): Promise<{Authorization: string}> {
    return {Authorization: `Contributor ${await getContributorSecret()}`};
}

function parseBody(raw: unknown): unknown {
    if (typeof raw !== 'string') return raw;
    if (raw.length === 0) return undefined;
    try {
        return JSON.parse(raw);
    } catch {
        return raw;
    }
}

async function askServer(
    timeoutMs: number,
    call: (signal: AbortSignal) => Promise<OpenApiCallResult>,
): Promise<ServerAnswer | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const {data, error, response} = await call(controller.signal);
        if (response.status < 500) {
            serverAnsweredListener?.();
        }
        return {status: response.status, body: parseBody(data ?? error)};
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

export function classifyResponse<T>(
    status: number,
    body: unknown,
    okStatuses: readonly number[],
    mapData: (body: unknown, status: number) => T,
): ApiResult<T> {
    if (okStatuses.includes(status)) {
        try {
            return {ok: true, data: mapData(body, status)};
        } catch {
            return {ok: false, kind: 'failed', code: MALFORMED_RESPONSE};
        }
    }

    if (status >= 500 || status === 408 || status === 429) {
        return {ok: false, kind: 'retry'};
    }

    const code = typeof body === 'object' && body !== null ? (body as {code?: unknown}).code : undefined;
    if (typeof code === 'string' && code.length > 0) {
        return {ok: false, kind: 'failed', code};
    }

    return {ok: false, kind: 'failed', code: `unexpected_${status}`};
}

async function request<T>(
    timeoutMs: number,
    okStatuses: readonly number[],
    mapData: (body: unknown, status: number) => T,
    call: (signal: AbortSignal) => Promise<OpenApiCallResult>,
): Promise<ApiResult<T>> {
    const answer = await askServer(timeoutMs, call);
    if (answer === null) {
        return {ok: false, kind: 'retry'};
    }
    return classifyResponse(answer.status, answer.body, okStatuses, mapData);
}

export async function checkHealth(): Promise<boolean> {
    const answer = await askServer(HEALTH_TIMEOUT_MS, (signal) =>
        apiClient().GET('/v2/health', {signal, parseAs: 'text'}),
    );
    return answer !== null && answer.status >= 200 && answer.status < 300;
}

export async function joinInvitation(token: string, nickname: string): Promise<ApiResult<JoinedMap>> {
    const secret = await getContributorSecret();

    return request(
        REQUEST_TIMEOUT_MS,
        [200, 201],
        (body, status) => {
            const data = body as Partial<components['schemas']['JoinResponse']> | undefined;
            if (!data?.map_id || !data?.map_name) {
                throw new Error('Malformed join response');
            }
            return {mapId: data.map_id, mapName: data.map_name, alreadyJoined: status === 200};
        },
        (signal) =>
            apiClient().POST('/v2/invitations/join', {
                body: {token, nickname, secret},
                signal,
                parseAs: 'text',
            }),
    );
}

export async function listMaps(): Promise<ApiResult<ContributorMap[]>> {
    const headers = await contributorHeaders();

    return request(
        REQUEST_TIMEOUT_MS,
        [200],
        (body) => {
            const data = body as Partial<components['schemas']['MapsResponse']> | undefined;
            if (!Array.isArray(data?.maps)) {
                throw new Error('Malformed maps response');
            }

            return data.maps
                .filter((item) => item.role === 'contributor')
                .map((item) => ({
                    id: item.map_id,
                    name: item.map_name ?? '',
                    nickname: item.nickname ?? '',
                    bot: item.bot ?? null,
                }));
        },
        (signal) => apiClient().GET('/v2/maps', {headers, signal, parseAs: 'text'}),
    );
}

export async function createPoint(point: CreatePointRequest): Promise<ApiResult<{serverGeneratedId: string}>> {
    const headers = await contributorHeaders();

    return request(
        REQUEST_TIMEOUT_MS,
        [200, 201],
        (body) => {
            const data = body as Partial<components['schemas']['CreatePointResponse']> | undefined;
            if (!data?.id) {
                throw new Error('Malformed createPoint response');
            }
            return {serverGeneratedId: data.id};
        },
        (signal) => apiClient().POST('/v2/points', {body: point, headers, signal, parseAs: 'text'}),
    );
}

export async function uploadMedia(
    serverGeneratedPointId: string,
    mediaFileName: string,
    capturedAtIso: string,
): Promise<ApiResult<{mediaServerId: string | null}>> {
    const file = mediaFile(mediaFileName);

    if (!file.exists) {
        return {ok: false, kind: 'failed', code: 'file_missing'};
    }

    const headers = await contributorHeaders();
    const result = await request(
        FILE_TIMEOUT_MS,
        [200, 201],
        (body) => {
            const data = body as Partial<components['schemas']['MediaResponse']> | undefined;
            if (!data?.id) {
                throw new Error('Malformed media response');
            }
            return {mediaServerId: data.id as string | null};
        },
        (signal) =>
            apiClient().POST('/v2/points/{point_id}/media', {
                params: {path: {point_id: serverGeneratedPointId}},
                body: {file: file as unknown as string, captured_at: capturedAtIso},
                bodySerializer: (body) => {
                    const form = new FormData();
                    form.append('file', body.file as unknown as Blob);
                    form.append('captured_at', body.captured_at);
                    return form;
                },
                fetch: expoFetch as unknown as (request: Request) => Promise<Response>,
                headers,
                signal,
                parseAs: 'text',
            }),
    );

    if (!result.ok && result.kind === 'failed' && result.code === 'media_already_attached') {
        return {ok: true, data: {mediaServerId: null}};
    }

    return result;
}

export async function addSurveyAnswer(
    serverGeneratedPointId: string,
    answer: AddSurveyAnswerRequest,
): Promise<ApiResult<null>> {
    const headers = await contributorHeaders();

    return request(
        REQUEST_TIMEOUT_MS,
        [201],
        () => null,
        (signal) =>
            apiClient().POST('/v2/points/{point_id}/survey-answers', {
                params: {path: {point_id: serverGeneratedPointId}},
                body: answer,
                headers,
                signal,
                parseAs: 'text',
            }),
    );
}

export type HistoryRequest = {before: string; cursor: string | null};

export async function listMapPoints(mapId: string, page: HistoryRequest): Promise<ApiResult<HistoryPage>> {
    const headers = await contributorHeaders();
    const query = page.cursor ? {before: page.before, cursor: page.cursor} : {before: page.before};

    return request(
        REQUEST_TIMEOUT_MS,
        [200],
        (body) => {
            const data = body as Partial<HistoryPage> | undefined;
            if (!Array.isArray(data?.points)) {
                throw new Error('Malformed history response');
            }
            return {points: data.points, next: data.next ?? null};
        },
        (signal) =>
            apiClient().GET('/v2/maps/{map_id}/points', {
                params: {path: {map_id: mapId}, query},
                headers,
                signal,
                parseAs: 'text',
            }),
    );
}

export async function getMediaSource(mediaServerId: string): Promise<{uri: string; headers: Record<string, string>}> {
    return {
        uri: `${getApiUrl()}/v2/media/${encodeURIComponent(mediaServerId)}`,
        headers: await contributorHeaders(),
    };
}
