import type {ApiClient, HistoryPage, Result, ServerPoint} from '@/api';
import {createHistory, type History} from '@/history';

type Api = Pick<ApiClient, 'history'>;

type Harness = {
    history: History;
    api: {history: jest.Mock<ReturnType<Api['history']>, Parameters<Api['history']>>};
    online: {value: boolean};
    forbidden: string[];
};

function point(id: string, time = 1000): ServerPoint {
    return {server_id: id, time, latitude: -34.6, longitude: -58.38, media: null, answers: []};
}

function page(points: ServerPoint[], next: string | null = null): Result<HistoryPage> {
    return {kind: 'data', data: {points, next}};
}

function startHarness(first: Result<HistoryPage> = page([])): Harness {
    const online = {value: true};
    const forbidden: string[] = [];
    const api: Harness['api'] = {
        history: jest.fn<ReturnType<Api['history']>, Parameters<Api['history']>>(async () => first),
    };

    const history = createHistory({
        api,
        isOnline: () => online.value,
        onForbidden: (mapId) => forbidden.push(mapId),
        log: () => undefined,
    });

    return {history, api, online, forbidden};
}

function idsOf(harness: Harness, mapId = 'map-1'): string[] {
    return harness.history.state(mapId).points.map((item) => item.server_id);
}

function deferred<T>() {
    let release: (value: T) => void = () => undefined;
    const released = new Promise<T>((resolve) => {
        release = resolve;
    });

    return {released, release};
}

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('a map that was never opened', () => {
    it('has no points, nothing more to load, and nothing wrong', () => {
        const harness = startHarness();

        expect(harness.history.state('map-1')).toEqual({points: [], status: 'ready', has_more: false});
    });
});

describe('the first page', () => {
    it('is asked for when the chat opens, and shows the points as the server gave them', async () => {
        const harness = startHarness(page([point('newer', 2000), point('older', 1000)], 'cursor-2'));

        await harness.history.first('map-1');

        expect(harness.api.history).toHaveBeenCalledWith('map-1', null);
        expect(idsOf(harness)).toEqual(['newer', 'older']);
        expect(harness.history.state('map-1')).toMatchObject({status: 'ready', has_more: true});
    });

    it('has nothing more to load when the server has no cursor to give', async () => {
        const harness = startHarness(page([point('only')]));

        await harness.history.first('map-1');

        expect(harness.history.state('map-1').has_more).toBe(false);
    });

    it('is not asked for without a connection, and nothing changes', async () => {
        const harness = startHarness(page([point('a')]));
        harness.online.value = false;

        await harness.history.first('map-1');

        expect(harness.api.history).not.toHaveBeenCalled();
        expect(harness.history.state('map-1')).toEqual({points: [], status: 'ready', has_more: false});
    });

    it('keeps the maps apart', async () => {
        const harness = startHarness(page([point('a')]));

        await harness.history.first('map-1');

        expect(harness.history.state('map-2').points).toEqual([]);
    });
});

describe('when the first page cannot be had', () => {
    it('says it failed, keeps what was loaded, and is fine again when the mapper retries', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValueOnce({kind: 'failure'});
        await harness.history.first('map-1');
        expect(harness.history.state('map-1')).toMatchObject({status: 'failed'});
        expect(idsOf(harness)).toEqual(['a']);

        await harness.history.first('map-1');
        expect(harness.history.state('map-1').status).toBe('ready');
    });

    it('says it failed when the server answers something nobody expected', async () => {
        const harness = startHarness({kind: 'unexpected', detail: 'The server answered 418'});

        await harness.history.first('map-1');

        expect(harness.history.state('map-1').status).toBe('failed');
    });

    it('says it failed when the server rejects for a reason that is not about access', async () => {
        const harness = startHarness({kind: 'rejected', reason: 'invalid_cursor'});

        await harness.history.first('map-1');

        expect(harness.history.state('map-1').status).toBe('failed');
        expect(harness.forbidden).toEqual([]);
    });

    it.each(['not_authorized', 'contributor_removed'])(
        'says the mapper has no access when the server says %s, drops what it had, and tells it once',
        async (reason) => {
            const harness = startHarness(page([point('a')], 'cursor-2'));
            await harness.history.first('map-1');

            harness.api.history.mockResolvedValue({kind: 'rejected', reason});
            await harness.history.first('map-1');

            expect(harness.history.state('map-1')).toEqual({points: [], status: 'forbidden', has_more: false});
            expect(harness.forbidden).toEqual(['map-1']);
        },
    );
});

describe('loading more', () => {
    it('asks for the page after the cursor, and puts it after the points it has', async () => {
        const harness = startHarness(page([point('a', 3000), point('b', 2000)], 'cursor-2'));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValue(page([point('c', 1000)], null));
        await harness.history.more('map-1');

        expect(harness.api.history).toHaveBeenLastCalledWith('map-1', 'cursor-2');
        expect(idsOf(harness)).toEqual(['a', 'b', 'c']);
        expect(harness.history.state('map-1')).toMatchObject({status: 'ready', has_more: false});
    });

    it('does not repeat a point that comes again', async () => {
        const harness = startHarness(page([point('a'), point('b')], 'cursor-2'));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValue(page([point('b'), point('c')], null));
        await harness.history.more('map-1');

        expect(idsOf(harness)).toEqual(['a', 'b', 'c']);
    });

    it('shows that it is loading while it waits for the server', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');
        const answer = deferred<Result<HistoryPage>>();
        harness.api.history.mockReturnValue(answer.released);

        const loading = harness.history.more('map-1');
        await Promise.resolve();
        expect(harness.history.state('map-1').status).toBe('loading_more');

        answer.release(page([point('b')]));
        await loading;
        expect(harness.history.state('map-1').status).toBe('ready');
    });

    it('asks once for a request that is made twice before the server answers', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');
        harness.api.history.mockClear();
        harness.api.history.mockResolvedValue(page([point('b')], 'cursor-3'));

        await Promise.all([harness.history.more('map-1'), harness.history.more('map-1')]);

        expect(harness.api.history).toHaveBeenCalledTimes(1);
    });

    it('asks for nothing when there is nothing more to load', async () => {
        const harness = startHarness(page([point('a')], null));
        await harness.history.first('map-1');
        harness.api.history.mockClear();

        await harness.history.more('map-1');

        expect(harness.api.history).not.toHaveBeenCalled();
    });

    it('asks for nothing without a connection, and the state stays as it was', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');
        harness.api.history.mockClear();
        harness.online.value = false;

        await harness.history.more('map-1');

        expect(harness.api.history).not.toHaveBeenCalled();
        expect(harness.history.state('map-1')).toMatchObject({status: 'ready', has_more: true});
    });

    it('says it failed, and keeps the points and the way to go on', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValueOnce({kind: 'failure'});
        await harness.history.more('map-1');

        expect(harness.history.state('map-1')).toMatchObject({status: 'failed', has_more: true});
        expect(idsOf(harness)).toEqual(['a']);

        harness.api.history.mockResolvedValue(page([point('b')], null));
        await harness.history.more('map-1');
        expect(idsOf(harness)).toEqual(['a', 'b']);
        expect(harness.history.state('map-1').status).toBe('ready');
    });

    it('says the mapper has no access when the server says so', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValue({kind: 'rejected', reason: 'contributor_removed'});
        await harness.history.more('map-1');

        expect(harness.history.state('map-1').status).toBe('forbidden');
        expect(harness.forbidden).toEqual(['map-1']);
    });
});

describe('asking for the first page again', () => {
    it('puts the new points first, keeps the older pages already loaded, and the way to go on after them', async () => {
        const harness = startHarness(page([point('a', 3000), point('b', 2000)], 'cursor-2'));
        await harness.history.first('map-1');
        harness.api.history.mockResolvedValue(page([point('c', 1000)], 'cursor-3'));
        await harness.history.more('map-1');

        harness.api.history.mockResolvedValue(page([point('new', 4000), point('a', 3000)], 'cursor-2-again'));
        await harness.history.first('map-1');

        expect(idsOf(harness)).toEqual(['new', 'a', 'b', 'c']);
        expect(harness.history.state('map-1').has_more).toBe(true);

        harness.api.history.mockResolvedValue(page([point('d', 500)], null));
        await harness.history.more('map-1');
        expect(harness.api.history).toHaveBeenLastCalledWith('map-1', 'cursor-3');
    });

    it('takes the cursor of the new first page when no other page was loaded', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');

        harness.api.history.mockResolvedValue(page([point('new'), point('a')], 'cursor-after-a'));
        await harness.history.first('map-1');
        harness.api.history.mockResolvedValue(page([], null));
        await harness.history.more('map-1');

        expect(harness.api.history).toHaveBeenLastCalledWith('map-1', 'cursor-after-a');
    });

    it('joins the requests made before the first one starts, but makes one more for those made while it is being answered', async () => {
        const harness = startHarness();
        const together = await Promise.all([harness.history.first('map-1'), harness.history.first('map-1')]);
        expect(together).toHaveLength(2);
        expect(harness.api.history).toHaveBeenCalledTimes(1);
        harness.api.history.mockClear();

        const answer = deferred<Result<HistoryPage>>();
        harness.api.history.mockReturnValueOnce(answer.released);
        const calls = [harness.history.first('map-1')];
        await jest.advanceTimersByTimeAsync(0);
        calls.push(harness.history.first('map-1'), harness.history.first('map-1'));
        answer.release(page([point('a')]));
        await Promise.all(calls);

        expect(harness.api.history).toHaveBeenCalledTimes(2);
    });
});

describe('after something was delivered', () => {
    it('asks for the first page again a second later', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('map-1');
        harness.api.history.mockClear();

        harness.history.deliveredOn('map-1');
        await jest.advanceTimersByTimeAsync(999);
        expect(harness.api.history).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(harness.api.history).toHaveBeenCalledWith('map-1', null);
    });

    it('asks once when several points are delivered together', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('map-1');
        harness.api.history.mockClear();

        harness.history.deliveredOn('map-1');
        await jest.advanceTimersByTimeAsync(400);
        harness.history.deliveredOn('map-1');
        await jest.advanceTimersByTimeAsync(400);
        harness.history.deliveredOn('map-1');
        await jest.advanceTimersByTimeAsync(2000);

        expect(harness.api.history).toHaveBeenCalledTimes(1);
    });

    it('asks for nothing about a map that is not open', async () => {
        const harness = startHarness(page([point('a')]));

        harness.history.deliveredOn('map-1');
        await jest.advanceTimersByTimeAsync(2000);

        expect(harness.api.history).not.toHaveBeenCalled();
    });

    it('asks for nothing when the chat was closed before the second passed', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('map-1');
        harness.api.history.mockClear();

        harness.history.deliveredOn('map-1');
        harness.history.close('map-1');
        await jest.advanceTimersByTimeAsync(2000);

        expect(harness.api.history).not.toHaveBeenCalled();
    });
});

describe('when the connection comes back', () => {
    it('asks again for the first page of the maps that are open, and of no other', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('open');
        await harness.history.first('closed');
        harness.history.close('closed');
        harness.api.history.mockClear();

        harness.history.reconnected();
        await harness.history.whenIdle();

        expect(harness.api.history.mock.calls).toEqual([['open', null]]);
    });

    it('opens a chat that was opened without a connection, as soon as there is one', async () => {
        const harness = startHarness(page([point('a')]));
        harness.online.value = false;
        await harness.history.first('map-1');

        harness.online.value = true;
        harness.history.reconnected();
        await harness.history.whenIdle();

        expect(idsOf(harness)).toEqual(['a']);
    });
});

describe('closing a chat', () => {
    it('drops what was loaded', async () => {
        const harness = startHarness(page([point('a')], 'cursor-2'));
        await harness.history.first('map-1');

        harness.history.close('map-1');

        expect(harness.history.state('map-1')).toEqual({points: [], status: 'ready', has_more: false});
    });

    it('is not undone by an answer that arrives afterwards', async () => {
        const harness = startHarness();
        const answer = deferred<Result<HistoryPage>>();
        harness.api.history.mockReturnValue(answer.released);

        const opening = harness.history.first('map-1');
        await Promise.resolve();
        harness.history.close('map-1');
        answer.release(page([point('late')]));
        await opening;

        expect(harness.history.state('map-1').points).toEqual([]);
    });
});

describe('an answer that arrives after the chat was closed', () => {
    it('does not tell that the mapper has no access, nor that anything changed', async () => {
        const harness = startHarness();
        const answer = deferred<Result<HistoryPage>>();
        harness.api.history.mockReturnValue(answer.released);
        const opening = harness.history.first('map-1');
        await jest.advanceTimersByTimeAsync(0);
        harness.history.close('map-1');
        const listener = jest.fn();
        harness.history.subscribe(listener);

        answer.release({kind: 'rejected', reason: 'contributor_removed'});
        await opening;

        expect(harness.forbidden).toEqual([]);
        expect(listener).not.toHaveBeenCalled();
    });
});

describe('telling what changed', () => {
    it('tells the listeners when the state of a map changes, and not after they stop listening', async () => {
        const harness = startHarness(page([point('a')]));
        const listener = jest.fn();
        const stop = harness.history.subscribe(listener);

        await harness.history.first('map-1');
        expect(listener).toHaveBeenCalled();

        listener.mockClear();
        stop();
        harness.history.close('map-1');
        expect(listener).not.toHaveBeenCalled();
    });

    it('gives the same state, as the same object, until it changes', async () => {
        const harness = startHarness(page([point('a')]));
        await harness.history.first('map-1');

        const before = harness.history.state('map-1');

        expect(harness.history.state('map-1')).toBe(before);
        expect(harness.history.state('other')).toBe(harness.history.state('other'));

        harness.api.history.mockResolvedValue(page([point('b')]));
        await harness.history.first('map-1');

        expect(harness.history.state('map-1')).not.toBe(before);
    });
});
