import {readCreatedPoint, readHistoryPage, readJoinedMap, readMaps, UnexpectedBody} from './readers';
import type {components} from './schema';
import type {ApiClient, ApiDependencies, Result} from './types';

type Schemas = components['schemas'];

const HEALTH_TIMEOUT_MS = 5000;
const REQUEST_TIMEOUT_MS = 20000;
const FILE_TIMEOUT_MS = 120000;

type Request = {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    json?: unknown;
    form?: FormData;
    authorized: boolean;
    timeoutMs: number;
    successes: number[];
};

type Answered = {status: number; body: unknown};

function classify<T>(
    answered: Answered | null,
    successes: number[],
    read: (body: unknown, status: number) => T,
): Result<T> {
    if (answered === null) {
        return {kind: 'failure'};
    }

    const {status, body} = answered;

    if (successes.includes(status)) {
        try {
            return {kind: 'data', data: read(body, status)};
        } catch (error) {
            if (error instanceof UnexpectedBody) {
                return {kind: 'unexpected', detail: error.message};
            }

            throw error;
        }
    }

    if (status >= 500 || status === 408 || status === 429) {
        return {kind: 'failure'};
    }

    const code = typeof body === 'object' && body !== null ? (body as {code?: unknown}).code : undefined;

    if (status !== 401 && typeof code === 'string') {
        return {kind: 'rejected', reason: code};
    }

    return {kind: 'unexpected', detail: `The server answered ${status}`};
}

export function createApiClient(dependencies: ApiDependencies): ApiClient {
    const baseUrl = dependencies.baseUrl.replace(/\/+$/, '');

    async function send(request: Request, reports: boolean): Promise<Answered | null> {
        const headers: Record<string, string> = {};

        if (request.authorized) {
            headers.Authorization = `Contributor ${await dependencies.secret()}`;
        }

        if (request.json !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), request.timeoutMs);
        const sendRequest = request.form === undefined ? dependencies.fetch : dependencies.uploadFetch;

        try {
            const response = await sendRequest(`${baseUrl}${request.path}`, {
                method: request.method,
                headers,
                body: request.form ?? (request.json === undefined ? undefined : JSON.stringify(request.json)),
                signal: controller.signal,
            });
            const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);

            if (reports) {
                dependencies.reachability(true);
            }

            return {status: response.status, body};
        } catch {
            if (reports) {
                dependencies.reachability(false);
            }

            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    async function call<T>(
        request: Request,
        read: (body: unknown, status: number) => T,
    ): Promise<Result<T>> {
        return classify(await send(request, true), request.successes, read);
    }

    const nothing = () => null;
    const point = (pointId: string) => `/v2/points/${encodeURIComponent(pointId)}`;

    return {
        async health() {
            const answered = await send(
                {method: 'GET', path: '/v2/health', authorized: false, timeoutMs: HEALTH_TIMEOUT_MS, successes: []},
                false,
            );

            return answered !== null && answered.status >= 200 && answered.status < 300;
        },
        join: ({token, nickname}) =>
            dependencies.secret().then((secret) =>
                call(
                    {
                        method: 'POST',
                        path: '/v2/invitations/join',
                        json: {token, nickname, secret} satisfies Schemas['JoinRequest'],
                        authorized: false,
                        timeoutMs: REQUEST_TIMEOUT_MS,
                        successes: [200, 201],
                    },
                    readJoinedMap,
                ),
            ),
        maps: () =>
            call(
                {method: 'GET', path: '/v2/maps', authorized: true, timeoutMs: REQUEST_TIMEOUT_MS, successes: [200]},
                readMaps,
            ),
        createPoint: (newPoint) =>
            call(
                {
                    method: 'POST',
                    path: '/v2/points',
                    json: newPoint,
                    authorized: true,
                    timeoutMs: REQUEST_TIMEOUT_MS,
                    successes: [200, 201],
                },
                readCreatedPoint,
            ),
        async attachMedia(pointId, media) {
            const file = dependencies.openFile(media.file);

            if (file === null) {
                return {kind: 'rejected', reason: 'file_missing'};
            }

            const form = new FormData();
            form.append('file', file);
            form.append('captured_at', media.captured_at);

            return call(
                {
                    method: 'POST',
                    path: `${point(pointId)}/media`,
                    form,
                    authorized: true,
                    timeoutMs: FILE_TIMEOUT_MS,
                    successes: [201],
                },
                nothing,
            );
        },
        answer: (pointId, answer) =>
            call(
                {
                    method: 'POST',
                    path: `${point(pointId)}/survey-answers`,
                    json: {
                        question_id: answer.question_id,
                        question: answer.question,
                        answer: answer.answer,
                        ...(answer.answered_at === null ? {} : {answered_at: answer.answered_at}),
                        ...(answer.option_number === null ? {} : {option_number: answer.option_number}),
                        ...(answer.options === null ? {} : {options: answer.options}),
                    } satisfies Schemas['AddSurveyAnswerRequest'],
                    authorized: true,
                    timeoutMs: REQUEST_TIMEOUT_MS,
                    successes: [201],
                },
                nothing,
            ),
        deleteAnswers: (pointId) =>
            call(
                {
                    method: 'DELETE',
                    path: `${point(pointId)}/survey-answers`,
                    authorized: true,
                    timeoutMs: REQUEST_TIMEOUT_MS,
                    successes: [204],
                },
                nothing,
            ),
        async mediaSource(mediaId) {
            return {
                uri: `${baseUrl}/v2/media/${encodeURIComponent(mediaId)}`,
                headers: {Authorization: `Contributor ${await dependencies.secret()}`},
            };
        },
        history: (mapId, cursor) =>
            call(
                {
                    method: 'GET',
                    path: `/v2/maps/${encodeURIComponent(mapId)}/points${cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`}`,
                    authorized: true,
                    timeoutMs: REQUEST_TIMEOUT_MS,
                    successes: [200],
                },
                readHistoryPage,
            ),
    };
}
