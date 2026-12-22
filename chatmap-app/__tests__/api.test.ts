import {
    addSurveyAnswer,
    checkHealth,
    classifyResponse,
    createPoint,
    joinInvitation,
    listMapPoints,
    listMaps,
    resetSecretCacheForTests,
    setServerAnsweredListener,
    uploadMedia,
} from '@/lib/api';

const mockGetItem = jest.fn<Promise<string | null>, [string]>();
const mockSetItem = jest.fn<Promise<void>, [string, string]>();
const mockRandomBytes = jest.fn<Promise<Uint8Array>, [number]>();
const mockExpoFetch = jest.fn();
let mockFileExists = true;

jest.mock('expo-secure-store', () => ({
    getItemAsync: (key: string) => mockGetItem(key),
    setItemAsync: (key: string, value: string) => mockSetItem(key, value),
}));

jest.mock('expo-crypto', () => ({
    getRandomBytesAsync: (size: number) => mockRandomBytes(size),
    randomUUID: () => 'uuid-1',
}));

jest.mock('expo-file-system', () => ({
    Paths: {document: 'file:///documents'},
    Directory: class MockDirectory {
        create() {}
    },
    File: class MockFile {
        uri: string;
        constructor(...parts: string[]) {
            this.uri = parts.join('/');
        }
        get exists() {
            return mockFileExists;
        }
    },
}));

jest.mock('expo/fetch', () => ({
    fetch: (...args: unknown[]) => mockExpoFetch(...args),
}));

function jsonResponse(status: number, body?: unknown): Response {
    return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: {'Content-Type': 'application/json'},
    });
}

function textResponse(status: number, text: string): Response {
    return new Response(text, {status, headers: {'Content-Type': 'application/json'}});
}

function requestOf(mock: jest.Mock, call = 0): Request {
    return mock.mock.calls[call][0] as Request;
}

describe('classifyResponse', () => {
    const asIs = (body: unknown) => body;

    it('accepts the ok statuses of the endpoint', () => {
        expect(classifyResponse(201, {id: 'p1'}, [200, 201], asIs)).toEqual({ok: true, data: {id: 'p1'}});
    });

    it('asks to retry on server errors, timeouts and rate limits', () => {
        expect(classifyResponse(503, {code: 'storage_unavailable'}, [200], asIs)).toEqual({ok: false, kind: 'retry'});
        expect(classifyResponse(408, null, [200], asIs)).toEqual({ok: false, kind: 'retry'});
        expect(classifyResponse(429, null, [200], asIs)).toEqual({ok: false, kind: 'retry'});
    });

    it('fails with the code the server names', () => {
        expect(classifyResponse(409, {code: 'survey_closed', detail: 'Survey closed.'}, [201], asIs)).toEqual({
            ok: false,
            kind: 'failed',
            code: 'survey_closed',
        });
        expect(classifyResponse(401, {code: 'not_authenticated'}, [200], asIs)).toEqual({
            ok: false,
            kind: 'failed',
            code: 'not_authenticated',
        });
    });

    it('fails as unexpected when the server names no code', () => {
        expect(classifyResponse(400, {detail: 'bad'}, [200], asIs)).toEqual({
            ok: false,
            kind: 'failed',
            code: 'unexpected_400',
        });
        expect(classifyResponse(200, {}, [201], asIs)).toEqual({ok: false, kind: 'failed', code: 'unexpected_200'});
    });

    it('fails as malformed when an ok answer cannot be read', () => {
        const unreadable = () => {
            throw new Error('missing field');
        };
        expect(classifyResponse(200, {}, [200], unreadable)).toEqual({
            ok: false,
            kind: 'failed',
            code: 'malformed_response',
        });
    });
});

describe('API client', () => {
    const fetchMock = jest.fn();
    const serverAnswered = jest.fn();

    beforeEach(() => {
        process.env.EXPO_PUBLIC_API_URL = 'https://api.test/';
        resetSecretCacheForTests();
        mockFileExists = true;
        mockGetItem.mockReset().mockResolvedValue('saved-secret-token');
        mockSetItem.mockReset().mockResolvedValue(undefined);
        mockRandomBytes.mockReset().mockResolvedValue(new Uint8Array(32).fill(1));
        fetchMock.mockReset();
        mockExpoFetch.mockReset();
        serverAnswered.mockReset();
        setServerAnsweredListener(serverAnswered);
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    afterEach(() => {
        setServerAnsweredListener(null);
    });

    it('generates and stores a contributor secret when none exists, and joins without auth header', async () => {
        mockGetItem.mockResolvedValueOnce(null);
        fetchMock.mockResolvedValueOnce(jsonResponse(201, {contributor_id: 'c1', map_id: 'm1', map_name: 'Demo'}));

        const result = await joinInvitation('tok-1', 'Ana');

        expect(result).toEqual({ok: true, data: {mapId: 'm1', mapName: 'Demo', alreadyJoined: false}});
        expect(mockSetItem).toHaveBeenCalledWith('contributor-secret', expect.stringMatching(/^[A-Za-z0-9_-]{43}$/));

        const sent = requestOf(fetchMock);
        expect(sent.url).toBe('https://api.test/v2/invitations/join');
        expect(sent.method).toBe('POST');
        expect(sent.headers.get('Authorization')).toBeNull();
        expect(JSON.parse(await sent.text())).toEqual({
            token: 'tok-1',
            nickname: 'Ana',
            secret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        });
    });

    it('marks the join as already joined on HTTP 200', async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(200, {contributor_id: 'c1', map_id: 'm1', map_name: 'Demo'}));

        expect(await joinInvitation('tok-1', 'Ana')).toEqual({
            ok: true,
            data: {mapId: 'm1', mapName: 'Demo', alreadyJoined: true},
        });
    });

    it('keeps only the maps where the mapper contributes, and sends the contributor secret', async () => {
        fetchMock.mockResolvedValueOnce(
            jsonResponse(200, {
                maps: [
                    {map_id: 'm-own', map_name: 'Owned', role: 'owner', nickname: null, bot: null},
                    {map_id: 'm-1', map_name: 'Field', role: 'contributor', nickname: 'Ana', bot: null},
                ],
            }),
        );

        expect(await listMaps()).toEqual({ok: true, data: [{id: 'm-1', name: 'Field', nickname: 'Ana', bot: null}]});

        const sent = requestOf(fetchMock);
        expect(sent.url).toBe('https://api.test/v2/maps');
        expect(sent.headers.get('Authorization')).toBe('Contributor saved-secret-token');
    });

    it('creates a point and returns the id the server gave it', async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(201, {id: 'srv-point-1'}));

        const result = await createPoint({
            map_id: 'm1',
            latitude: -34.6,
            longitude: -58.4,
            time: '2026-01-01T12:00:00.000Z',
        });

        expect(result).toEqual({ok: true, data: {serverGeneratedId: 'srv-point-1'}});
    });

    it('fails an upload locally with file_missing when the file is not on the phone', async () => {
        mockFileExists = false;

        expect(await uploadMedia('srv-1', 'missing.jpg', '2026-01-01T12:00:00.000Z')).toEqual({
            ok: false,
            kind: 'failed',
            code: 'file_missing',
        });
        expect(mockExpoFetch).not.toHaveBeenCalled();
    });

    it('uploads the media through expo fetch as a form, and returns the id of the media', async () => {
        mockExpoFetch.mockResolvedValueOnce(
            jsonResponse(201, {id: 'media-1', content_type: 'image/jpeg', size: 10, captured_at: null, url: '/x'}),
        );

        const result = await uploadMedia('srv-1', 'photo.jpg', '2026-01-01T12:00:00.000Z');

        expect(result).toEqual({ok: true, data: {mediaServerId: 'media-1'}});
        expect(fetchMock).not.toHaveBeenCalled();
        const sent = requestOf(mockExpoFetch);
        expect(sent.url).toBe('https://api.test/v2/points/srv-1/media');
        expect(sent.headers.get('Authorization')).toBe('Contributor saved-secret-token');
    });

    it('takes the id of the media the point already had when an upload is retried', async () => {
        mockExpoFetch.mockResolvedValueOnce(
            jsonResponse(200, {id: 'media-1', content_type: 'image/jpeg', size: 10, captured_at: null, url: '/x'}),
        );

        expect(await uploadMedia('srv-1', 'photo.jpg', '2026-01-01T12:00:00.000Z')).toEqual({
            ok: true,
            data: {mediaServerId: 'media-1'},
        });
    });

    it('sends a survey answer as JSON to the point the server gave', async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(201, {}));

        await addSurveyAnswer('pt/1', {question_id: 'q1', question: 'Cond?', answer: 'Good'});

        const sent = requestOf(fetchMock);
        expect(sent.url).toBe('https://api.test/v2/points/pt%2F1/survey-answers');
        expect(sent.headers.get('Content-Type')).toBe('application/json');
    });

    it('asks to retry on a network error, and passes the cut and the cursor when listing the history', async () => {
        const before = '2026-11-22T12:00:00.000Z';

        fetchMock.mockRejectedValueOnce(new Error('offline'));
        expect(await listMapPoints('m1', {before, cursor: null})).toEqual({ok: false, kind: 'retry'});

        fetchMock.mockResolvedValueOnce(jsonResponse(200, {points: [], next: 'cur-2'}));
        expect(await listMapPoints('m1', {before, cursor: 'cur-1'})).toEqual({
            ok: true,
            data: {points: [], next: 'cur-2'},
        });
        const url = new URL(requestOf(fetchMock, 1).url);
        expect(url.pathname).toBe('/v2/maps/m1/points');
        expect(url.searchParams.get('before')).toBe(before);
        expect(url.searchParams.get('cursor')).toBe('cur-1');
    });

    it('fails, without retrying, when an ok answer is not valid JSON', async () => {
        fetchMock.mockResolvedValueOnce(textResponse(201, '{not json'));

        expect(await createPoint({map_id: 'm1', latitude: 0, longitude: 0, time: '2026-01-01T12:00:00.000Z'})).toEqual({
            ok: false,
            kind: 'failed',
            code: 'malformed_response',
        });
    });

    it('checks health without the contributor secret', async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(200, {status: 'ok'}));

        expect(await checkHealth()).toBe(true);
        const sent = requestOf(fetchMock);
        expect(sent.url).toBe('https://api.test/v2/health');
        expect(sent.headers.get('Authorization')).toBeNull();
    });

    it('tells that the server answered only when it really did', async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(403, {code: 'contributor_removed'}));
        await listMaps();
        expect(serverAnswered).toHaveBeenCalledTimes(1);

        fetchMock.mockRejectedValueOnce(new Error('offline'));
        await listMaps();
        fetchMock.mockResolvedValueOnce(jsonResponse(502));
        await listMaps();
        expect(serverAnswered).toHaveBeenCalledTimes(1);
    });
});
