import {createApiClient, type ApiClient, type HttpResponse} from '@/api';
import {toBase64Url} from '@/api/base64url';

type Call = {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string | FormData | undefined;
    signal: AbortSignal;
    viaUpload: boolean;
};

type Harness = {
    client: ApiClient;
    calls: Call[];
    reports: boolean[];
    reply: {current: (call: Call) => Promise<HttpResponse> | HttpResponse};
    files: Map<string, Blob>;
};

function json(status: number, body: unknown = {}): HttpResponse {
    return {status, json: async () => body};
}

function notJson(status: number): HttpResponse {
    return {
        status,
        json: async () => {
            throw new SyntaxError('Unexpected token');
        },
    };
}

function hangsUntilAborted(call: Call): Promise<HttpResponse> {
    return new Promise((_resolve, reject) => {
        call.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
}

function startClient(baseUrl = 'https://api.test'): Harness {
    const calls: Call[] = [];
    const reports: boolean[] = [];
    const files = new Map<string, Blob>();
    const reply: Harness['reply'] = {current: () => json(200)};

    const record =
        (viaUpload: boolean) =>
        async (url: string, init: Omit<Call, 'url' | 'viaUpload'>): Promise<HttpResponse> => {
            const call: Call = {url, ...init, viaUpload};
            calls.push(call);

            return reply.current(call);
        };

    const client = createApiClient({
        baseUrl,
        secret: async () => 'the-secret',
        fetch: record(false),
        uploadFetch: record(true),
        openFile: (uri) => files.get(uri) ?? null,
        reachability: (answered) => reports.push(answered),
    });

    return {client, calls, reports, reply, files};
}

const ANSWER = {
    question_id: 'condition',
    question: 'Condition?',
    answer: 'Bad',
    answered_at: null,
    option_number: null,
    options: null,
};

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('what every call to the server does', () => {
    it('writes the path after the address of the server, whether the address ends in a slash or not', async () => {
        const withSlash = startClient('https://api.test/');
        const withoutSlash = startClient('https://api.test');

        await withSlash.client.maps();
        await withoutSlash.client.maps();

        expect(withSlash.calls[0].url).toBe('https://api.test/v2/maps');
        expect(withoutSlash.calls[0].url).toBe('https://api.test/v2/maps');
    });

    it('sends the secret of the phone as the credential of the contributor', async () => {
        const harness = startClient();
        harness.reply.current = () => json(200, {maps: []});

        await harness.client.maps();

        expect(harness.calls[0].headers.Authorization).toBe('Contributor the-secret');
    });

    it('encodes the ids it puts in a path', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201);

        await harness.client.answer('point/1 ?', ANSWER);

        expect(harness.calls[0].url).toBe('https://api.test/v2/points/point%2F1%20%3F/survey-answers');
    });
});

describe('what an answer of the server means', () => {
    it.each([
        ['the data, when the server says it did it', 201, {}, {kind: 'data', data: null}],
        [
            'a rejection with the reason the server names, when the server says no',
            409,
            {code: 'survey_closed', detail: 'Survey closed.'},
            {kind: 'rejected', reason: 'survey_closed'},
        ],
        [
            'a rejection when the mapper may not do it',
            403,
            {code: 'not_authorized', detail: 'Not authorized.'},
            {kind: 'rejected', reason: 'not_authorized'},
        ],
        [
            'a rejection when what it names is gone',
            404,
            {code: 'point_not_found', detail: 'Point not found.'},
            {kind: 'rejected', reason: 'point_not_found'},
        ],
        ['a failure to retry, when the server is failing', 500, {}, {kind: 'failure'}],
        [
            'a failure to retry, when the server is not available',
            503,
            {code: 'storage_unavailable', detail: 'Storage unavailable.'},
            {kind: 'failure'},
        ],
        ['a failure to retry, when the request took too long for the server', 408, {}, {kind: 'failure'}],
        ['a failure to retry, when the server asks for less requests', 429, {}, {kind: 'failure'}],
    ])('is %s', async (_description, status, body, expected) => {
        const harness = startClient();
        harness.reply.current = () => json(status, body);

        expect(await harness.client.answer('point-1', ANSWER)).toEqual(expected);
    });

    it.each([
        ['credentials that were refused, as the app always sends them', 401, {code: 'invalid_credentials', detail: 'x'}],
        ['a validation error, which has no reason of the server', 422, {detail: [{msg: 'bad'}]}],
        ['a success the call does not know', 200, {}],
        ['an error whose reason is not a text', 409, {code: 42}],
    ])('is unexpected for %s', async (_description, status, body) => {
        const harness = startClient();
        harness.reply.current = () => json(status, body);

        expect((await harness.client.answer('point-1', ANSWER)).kind).toBe('unexpected');
    });

    it('is unexpected for an error that has no JSON, as the one of a proxy, unless it is a failure of the server', async () => {
        const harness = startClient();

        harness.reply.current = () => notJson(404);
        expect((await harness.client.answer('point-1', ANSWER)).kind).toBe('unexpected');

        harness.reply.current = () => notJson(502);
        expect((await harness.client.answer('point-1', ANSWER)).kind).toBe('failure');
    });

    it('is unexpected when a success has no JSON, for a call that needs the body', async () => {
        const harness = startClient();
        harness.reply.current = () => notJson(201);

        expect((await harness.client.createPoint(POINT)).kind).toBe('unexpected');
    });

    it('is a failure to retry when there is no network', async () => {
        const harness = startClient();
        harness.reply.current = () => {
            throw new TypeError('Network request failed');
        };

        expect(await harness.client.answer('point-1', ANSWER)).toEqual({kind: 'failure'});
    });

    it('is a failure to retry when the server does not answer in 20 seconds, and not before', async () => {
        const harness = startClient();
        harness.reply.current = hangsUntilAborted;
        let result: unknown = null;
        void harness.client.answer('point-1', ANSWER).then((value) => {
            result = value;
        });

        await jest.advanceTimersByTimeAsync(19999);
        expect(result).toBeNull();

        await jest.advanceTimersByTimeAsync(1);
        expect(result).toEqual({kind: 'failure'});
    });

    it('leaves no timer running once the server answered', async () => {
        const harness = startClient();

        await harness.client.answer('point-1', ANSWER);

        expect(jest.getTimerCount()).toBe(0);
    });

    it('tells that the server could not be reached when it did not answer, and that it could when it did', async () => {
        const harness = startClient();

        harness.reply.current = () => {
            throw new TypeError('Network request failed');
        };
        await harness.client.answer('point-1', ANSWER);
        harness.reply.current = () => json(503);
        await harness.client.answer('point-1', ANSWER);
        harness.reply.current = () => json(409, {code: 'survey_closed', detail: ''});
        await harness.client.answer('point-1', ANSWER);

        expect(harness.reports).toEqual([false, true, true]);
    });
});

const POINT = {
    map_id: 'map-1',
    latitude: -34.6,
    longitude: -58.38,
    time: '2026-05-01T12:00:00Z',
    message: null,
};

describe('health', () => {
    it('says whether the server answers well', async () => {
        const harness = startClient();

        harness.reply.current = () => json(200, {status: 'ok'});
        expect(await harness.client.health()).toBe(true);

        harness.reply.current = () => json(500);
        expect(await harness.client.health()).toBe(false);

        harness.reply.current = () => {
            throw new TypeError('Network request failed');
        };
        expect(await harness.client.health()).toBe(false);
    });

    it('asks without the credential, and does not tell the connection what it saw', async () => {
        const harness = startClient();

        await harness.client.health();

        expect(harness.calls[0]).toMatchObject({method: 'GET', url: 'https://api.test/v2/health'});
        expect(harness.calls[0].headers.Authorization).toBeUndefined();
        expect(harness.reports).toEqual([]);
    });

    it('is false when the server does not answer in 5 seconds', async () => {
        const harness = startClient();
        harness.reply.current = hangsUntilAborted;
        let result: boolean | null = null;
        void harness.client.health().then((value) => {
            result = value;
        });

        await jest.advanceTimersByTimeAsync(4999);
        expect(result).toBeNull();

        await jest.advanceTimersByTimeAsync(1);
        expect(result).toBe(false);
    });
});

describe('joining a map', () => {
    it('sends the invitation, the nickname and the secret, with no credential', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201, {contributor_id: 'c-1', map_id: 'map-1', map_name: 'Trees'});

        await harness.client.join({token: 'invitation-token', nickname: 'Ana'});

        expect(harness.calls[0]).toMatchObject({method: 'POST', url: 'https://api.test/v2/invitations/join'});
        expect(harness.calls[0].headers.Authorization).toBeUndefined();
        expect(JSON.parse(harness.calls[0].body as string)).toEqual({
            token: 'invitation-token',
            nickname: 'Ana',
            secret: 'the-secret',
        });
    });

    it('tells the map, and whether the mapper had already joined', async () => {
        const harness = startClient();

        harness.reply.current = () => json(201, {contributor_id: 'c-1', map_id: 'map-1', map_name: 'Trees'});
        expect(await harness.client.join({token: 't', nickname: 'Ana'})).toEqual({
            kind: 'data',
            data: {created: true, map_id: 'map-1', map_name: 'Trees'},
        });

        harness.reply.current = () => json(200, {contributor_id: 'c-1', map_id: 'map-1', map_name: 'Trees'});
        expect(await harness.client.join({token: 't', nickname: 'Ana'})).toEqual({
            kind: 'data',
            data: {created: false, map_id: 'map-1', map_name: 'Trees'},
        });
    });

    it('says why it was refused', async () => {
        const harness = startClient();

        harness.reply.current = () => json(404, {code: 'invitation_not_found', detail: ''});
        expect(await harness.client.join({token: 't', nickname: 'Ana'})).toEqual({
            kind: 'rejected',
            reason: 'invitation_not_found',
        });

        harness.reply.current = () => json(403, {code: 'contributor_removed', detail: ''});
        expect(await harness.client.join({token: 't', nickname: 'Ana'})).toEqual({
            kind: 'rejected',
            reason: 'contributor_removed',
        });
    });

    it('is unexpected when the map has no id', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201, {contributor_id: 'c-1'});

        expect((await harness.client.join({token: 't', nickname: 'Ana'})).kind).toBe('unexpected');
    });
});

describe('the maps of the mapper', () => {
    const BOT = {
        start: 'Hi',
        location: {prompt: 'Where?', error_message: 'Send a location'},
        media: {prompt: 'Photo?', error_message: 'Send a photo'},
        end: 'Thanks',
        max_attempts: {max_attempts_quantity: 3, notify_message: 'Too many', to_restart: 'Again', to_cancel: 'Cancel'},
        survey_questions: [],
    };

    it('lists the maps they contribute to, with their nickname and their bot', async () => {
        const harness = startClient();
        harness.reply.current = () =>
            json(200, {
                maps: [
                    {map_id: 'map-1', map_name: 'Trees', role: 'contributor', nickname: 'Ana', bot: BOT},
                    {map_id: 'map-2', map_name: null, role: 'contributor', nickname: 'Ana'},
                    {map_id: 'map-3', map_name: 'Mine', role: 'owner', nickname: null},
                    {map_id: 'map-4', map_name: 'Owned', role: 'owner', nickname: 'Ana'},
                ],
            });

        expect(await harness.client.maps()).toEqual({
            kind: 'data',
            data: [
                {map_id: 'map-1', map_name: 'Trees', nickname: 'Ana', bot: BOT},
                {map_id: 'map-2', map_name: null, nickname: 'Ana', bot: null},
            ],
        });
    });

    it('is unexpected when the list is not a list', async () => {
        const harness = startClient();
        harness.reply.current = () => json(200, {maps: 'none'});

        expect((await harness.client.maps()).kind).toBe('unexpected');
    });
});

describe('creating a point', () => {
    it('sends the point as it is', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201, {id: 'server-1'});

        await harness.client.createPoint(POINT);

        expect(harness.calls[0]).toMatchObject({method: 'POST', url: 'https://api.test/v2/points'});
        expect(harness.calls[0].headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(harness.calls[0].body as string)).toEqual(POINT);
    });

    it('gives the id the server made, and whether it made it now or had it already', async () => {
        const harness = startClient();

        harness.reply.current = () => json(201, {id: 'server-1'});
        expect(await harness.client.createPoint(POINT)).toEqual({kind: 'data', data: {id: 'server-1', created: true}});

        harness.reply.current = () => json(200, {id: 'server-1'});
        expect(await harness.client.createPoint(POINT)).toEqual({kind: 'data', data: {id: 'server-1', created: false}});
    });

    it('is unexpected when the answer has no id', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201, {});

        expect((await harness.client.createPoint(POINT)).kind).toBe('unexpected');
    });

    it('says why the point was refused', async () => {
        const harness = startClient();
        harness.reply.current = () => json(403, {code: 'not_authorized', detail: ''});

        expect(await harness.client.createPoint(POINT)).toEqual({kind: 'rejected', reason: 'not_authorized'});
    });
});

describe('adding the media of a point', () => {
    const MEDIA = {file: 'file:///photo.jpg', captured_at: '2026-05-01T12:00:05Z'};

    it('sends the file and when it was taken, through the connection made for files, with no type of content', async () => {
        const harness = startClient();
        harness.files.set(MEDIA.file, new Blob(['photo bytes']));
        harness.reply.current = () => json(201);

        expect(await harness.client.attachMedia('server-1', MEDIA)).toEqual({kind: 'data', data: null});

        const call = harness.calls[0];
        expect(call).toMatchObject({method: 'POST', url: 'https://api.test/v2/points/server-1/media', viaUpload: true});
        expect(call.headers['Content-Type']).toBeUndefined();
        expect(call.headers.Authorization).toBe('Contributor the-secret');
        const form = call.body as FormData;
        expect(form.get('captured_at')).toBe(MEDIA.captured_at);
        expect(form.get('file')).toBeInstanceOf(Blob);
    });

    it('is rejected, without asking the server, when the file is no longer on the phone', async () => {
        const harness = startClient();

        expect(await harness.client.attachMedia('server-1', MEDIA)).toEqual({kind: 'rejected', reason: 'file_missing'});
        expect(harness.calls).toEqual([]);
    });

    it('says why the server refused it', async () => {
        const harness = startClient();
        harness.files.set(MEDIA.file, new Blob(['x']));
        harness.reply.current = () => json(415, {code: 'unsupported_media_type', detail: ''});

        expect(await harness.client.attachMedia('server-1', MEDIA)).toEqual({
            kind: 'rejected',
            reason: 'unsupported_media_type',
        });
    });

    it('waits 2 minutes for the server, and not more', async () => {
        const harness = startClient();
        harness.files.set(MEDIA.file, new Blob(['x']));
        harness.reply.current = hangsUntilAborted;
        let result: unknown = null;
        void harness.client.attachMedia('server-1', MEDIA).then((value) => {
            result = value;
        });

        await jest.advanceTimersByTimeAsync(119999);
        expect(result).toBeNull();

        await jest.advanceTimersByTimeAsync(1);
        expect(result).toEqual({kind: 'failure'});
    });
});

describe('answers', () => {
    it('sends what the mapper answered, leaving out what it has no value for', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201);

        await harness.client.answer('server-1', ANSWER);

        expect(harness.calls[0]).toMatchObject({method: 'POST', url: 'https://api.test/v2/points/server-1/survey-answers'});
        expect(JSON.parse(harness.calls[0].body as string)).toEqual({
            question_id: 'condition',
            question: 'Condition?',
            answer: 'Bad',
        });
    });

    it('sends the time, the option and the options when it has them', async () => {
        const harness = startClient();
        harness.reply.current = () => json(201);

        await harness.client.answer('server-1', {
            ...ANSWER,
            answered_at: '2026-05-01T12:00:10Z',
            option_number: 2,
            options: ['Good', 'Bad'],
        });

        expect(JSON.parse(harness.calls[0].body as string)).toEqual({
            question_id: 'condition',
            question: 'Condition?',
            answer: 'Bad',
            answered_at: '2026-05-01T12:00:10Z',
            option_number: 2,
            options: ['Good', 'Bad'],
        });
    });

    it('deletes the answers of a point', async () => {
        const harness = startClient();
        harness.reply.current = () => json(204);

        expect(await harness.client.deleteAnswers('server-1')).toEqual({kind: 'data', data: null});
        expect(harness.calls[0]).toMatchObject({method: 'DELETE', url: 'https://api.test/v2/points/server-1/survey-answers'});
    });
});

describe('the history of a map', () => {
    const SERVER_POINT = {
        id: 'server-1',
        time: '2026-05-01T12:00:00Z',
        latitude: -34.6,
        longitude: -58.38,
        message: null,
        media: {id: 'media-1', content_type: 'video/mp4', size: 10, captured_at: null, url: '/v2/media/media-1'},
        survey_answers: [
            {question: 'Condition?', answer: 'Bad', answered_at: null, option_number: 2, options: ['Good', 'Bad']},
            {question: 'Comment?', answer: 'near the river'},
        ],
    };

    it('asks for the first page, or for the one after a cursor that it encodes', async () => {
        const harness = startClient();
        harness.reply.current = () => json(200, {points: [], next: null});

        await harness.client.history('map-1', null);
        await harness.client.history('map-1', 'a b&c');

        expect(harness.calls.map((call) => call.url)).toEqual([
            'https://api.test/v2/maps/map-1/points',
            'https://api.test/v2/maps/map-1/points?cursor=a%20b%26c',
        ]);
    });

    it('gives each point as the app uses it, and the cursor of the next page', async () => {
        const harness = startClient();
        harness.reply.current = () => json(200, {points: [SERVER_POINT], next: 'cursor-2'});

        expect(await harness.client.history('map-1', null)).toEqual({
            kind: 'data',
            data: {
                next: 'cursor-2',
                points: [
                    {
                        server_id: 'server-1',
                        time: Date.parse('2026-05-01T12:00:00Z'),
                        latitude: -34.6,
                        longitude: -58.38,
                        media: {id: 'media-1', kind: 'video'},
                        answers: [
                            {question: 'Condition?', answer: 'Bad', option_number: 2, options: ['Good', 'Bad']},
                            {question: 'Comment?', answer: 'near the river', option_number: null, options: null},
                        ],
                    },
                ],
            },
        });
    });

    it.each([
        ['image/jpeg', 'photo'],
        ['video/mp4', 'video'],
        ['audio/mp4', 'audio'],
    ])('tells %s is a %s', async (contentType, kind) => {
        const harness = startClient();
        harness.reply.current = () =>
            json(200, {points: [{...SERVER_POINT, media: {...SERVER_POINT.media, content_type: contentType}}], next: null});

        const result = await harness.client.history('map-1', null);

        expect(result.kind === 'data' && result.data.points[0].media?.kind).toBe(kind);
    });

    it('has no answers for a point that came without them', async () => {
        const harness = startClient();
        const {survey_answers: _unused, ...withoutAnswers} = SERVER_POINT;
        harness.reply.current = () => json(200, {points: [{...withoutAnswers, media: null}], next: null});

        const result = await harness.client.history('map-1', null);

        expect(result.kind === 'data' && result.data.points[0]).toMatchObject({media: null, answers: []});
    });

    it('is unexpected when a point has a media that is neither a photo, a video nor an audio', async () => {
        const harness = startClient();
        harness.reply.current = () =>
            json(200, {points: [{...SERVER_POINT, media: {...SERVER_POINT.media, content_type: 'text/plain'}}], next: null});

        expect((await harness.client.history('map-1', null)).kind).toBe('unexpected');
    });

    it('says why the mapper has no access', async () => {
        const harness = startClient();
        harness.reply.current = () => json(403, {code: 'contributor_removed', detail: ''});

        expect(await harness.client.history('map-1', null)).toEqual({kind: 'rejected', reason: 'contributor_removed'});
    });
});

describe('where a media of the server is', () => {
    it('gives its address and the credential to ask for it, without asking the server', async () => {
        const harness = startClient();

        expect(await harness.client.mediaSource('media-1')).toEqual({
            uri: 'https://api.test/v2/media/media-1',
            headers: {Authorization: 'Contributor the-secret'},
        });
        expect(harness.calls).toEqual([]);
    });

    it('encodes the id, and does not double the slash of the address', async () => {
        const harness = startClient('https://api.test/');

        expect((await harness.client.mediaSource('a/b c')).uri).toBe('https://api.test/v2/media/a%2Fb%20c');
    });
});

describe('writing the secret as text', () => {
    it.each([
        [[], ''],
        [[102], 'Zg'],
        [[102, 111], 'Zm8'],
        [[102, 111, 111], 'Zm9v'],
        [[251, 255], '-_8'],
    ])('writes %j as %s', (bytes, expected) => {
        expect(toBase64Url(Uint8Array.from(bytes))).toBe(expected);
    });
});
