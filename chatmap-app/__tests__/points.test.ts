import type {ApiClient, Result} from '@/api';
import {mapsModule} from '@/maps';
import {createPoints, pointsModules, type MediaFiles, type Points, type PointsEvent} from '@/points';
import {createStorage, type Storage} from '@/storage';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

const MODULES = [mapsModule(), ...pointsModules()];

async function addMap(storage: Storage, mapId: string) {
    await storage.transaction((db) =>
        db.run('INSERT INTO maps (map_id, nickname, position) VALUES (?, ?, ?)', [mapId, 'Ana', 0]),
    );
}

const NOT_REACHED = {kind: 'failure'} as const;

type Api = Pick<ApiClient, 'createPoint' | 'attachMedia' | 'answer' | 'deleteAnswers'>;

type Harness = {
    storage: Storage;
    points: Points;
    api: {[Name in keyof Api]: jest.Mock<ReturnType<Api[Name]>, Parameters<Api[Name]>>};
    stored: Set<string>;
    events: PointsEvent[];
    online: {value: boolean};
};

function data<T>(value: T): Result<T> {
    return {kind: 'data', data: value};
}

async function startHarness(): Promise<Harness> {
    const storage = await createStorage(openNodeSqliteDriver(), MODULES);
    const stored = new Set<string>();
    let copies = 0;
    const online = {value: true};
    const events: PointsEvent[] = [];

    const files: MediaFiles = {
        keep: async (temporaryUri) => {
            copies += 1;
            const uri = `stored://${copies}-${temporaryUri}`;
            stored.add(uri);

            return uri;
        },
        stored: async () => [...stored],
        delete: async (uri) => {
            stored.delete(uri);
        },
    };

    const mockOf = <Name extends keyof Api>(implementation: Api[Name]) =>
        jest.fn<ReturnType<Api[Name]>, Parameters<Api[Name]>>(
            implementation as (...args: Parameters<Api[Name]>) => ReturnType<Api[Name]>,
        );

    const api: Harness['api'] = {
        createPoint: mockOf<'createPoint'>(async () => data({id: 'server-1', created: true})),
        attachMedia: mockOf<'attachMedia'>(async () => data(null)),
        answer: mockOf<'answer'>(async () => data(null)),
        deleteAnswers: mockOf<'deleteAnswers'>(async () => data(null)),
    };

    const points = createPoints({storage, api, files, isOnline: () => online.value, log: () => undefined});
    points.onEvent(async (_db, event) => {
        events.push(event);
    });

    await addMap(storage, 'map-1');

    return {storage, points, api, stored, events, online};
}

const LOCATION = {
    point_id: 'point-1',
    map_id: 'map-1',
    latitude: -34.6,
    longitude: -58.38,
    time: '2026-05-01T12:00:00Z',
};

const MEDIA = {point_id: 'point-1', file: 'file:///photo.jpg', captured_at: '2026-05-01T12:00:05Z'};

const ANSWER = {
    point_id: 'point-1',
    question_id: 'condition',
    question: 'Condition?',
    answer: 'Bad',
    option_number: 2,
    options: ['Good', 'Bad'],
    answered_at: '2026-05-01T12:00:10Z',
};

async function inTransaction(harness: Harness, work: (db: Parameters<Parameters<Storage['transaction']>[0]>[0]) => Promise<void>) {
    await harness.storage.transaction(work);
}

async function recordFullPoint(harness: Harness, options: {finish?: boolean; media?: boolean; answers?: boolean} = {}) {
    await inTransaction(harness, async (db) => {
        await harness.points.createPoint(db, LOCATION);

        if (options.media ?? true) {
            await harness.points.attachMedia(db, MEDIA);
        }

        if (options.answers ?? true) {
            await harness.points.recordAnswer(db, ANSWER);
        }

        if (options.finish ?? true) {
            await harness.points.finish(db, 'point-1');
        }
    });
}

async function statusesOf(harness: Harness, mapId = 'map-1') {
    return harness.storage.read((db) => harness.points.statuses(db, mapId));
}

async function idle(harness: Harness) {
    await harness.points.whenIdle();
}

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('sending a point', () => {
    it('sends the location to the server, by itself, as the point was recorded', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness, {media: false, answers: false});
        await idle(harness);

        expect(harness.api.createPoint).toHaveBeenCalledWith({
            map_id: 'map-1',
            latitude: -34.6,
            longitude: -58.38,
            time: '2026-05-01T12:00:00Z',
            message: null,
        });
    });

    it('sends the media and then each answer to the point the server made, in the order they were recorded', async () => {
        const harness = await startHarness();
        const order: string[] = [];
        harness.api.createPoint.mockImplementation(async () => {
            order.push('location');

            return data({id: 'server-9', created: true});
        });
        harness.api.attachMedia.mockImplementation(async () => {
            order.push('media');

            return data(null);
        });
        harness.api.answer.mockImplementation(async (_pointId, answer) => {
            order.push(`answer ${answer.question_id}`);

            return data(null);
        });

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.attachMedia(db, MEDIA);
            await harness.points.recordAnswer(db, ANSWER);
            await harness.points.recordAnswer(db, {...ANSWER, question_id: 'comment', option_number: null, options: null});
            await harness.points.finish(db, 'point-1');
        });
        await idle(harness);

        expect(order).toEqual(['location', 'media', 'answer condition', 'answer comment']);
        expect(harness.api.attachMedia.mock.calls[0][0]).toBe('server-9');
        expect(harness.api.answer.mock.calls.map((call) => call[0])).toEqual(['server-9', 'server-9']);
    });

    it('sends the answer as it was given', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness);
        await idle(harness);

        expect(harness.api.answer).toHaveBeenCalledWith('server-1', {
            question_id: 'condition',
            question: 'Condition?',
            answer: 'Bad',
            option_number: 2,
            options: ['Good', 'Bad'],
            answered_at: '2026-05-01T12:00:10Z',
        });
    });

    it('sends the copy of the media that it kept, and not the file it was given', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness);
        await idle(harness);

        expect(harness.api.attachMedia).toHaveBeenCalledWith('server-1', {
            file: 'stored://1-file:///photo.jpg',
            captured_at: '2026-05-01T12:00:05Z',
        });
    });

    it('sends nothing without a connection, and everything when it comes back', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        await recordFullPoint(harness);
        await idle(harness);
        expect(harness.api.createPoint).not.toHaveBeenCalled();

        harness.online.value = true;
        harness.points.reconnected();
        await idle(harness);

        expect(harness.api.createPoint).toHaveBeenCalledTimes(1);
        expect(harness.api.answer).toHaveBeenCalledTimes(1);
    });

    it('tries again after a failure, and a retry never leaves the point twice', async () => {
        const harness = await startHarness();
        harness.api.createPoint.mockResolvedValueOnce(NOT_REACHED);

        await recordFullPoint(harness, {media: false, answers: false});
        await idle(harness);
        await jest.advanceTimersByTimeAsync(5000);
        await idle(harness);

        expect(harness.api.createPoint).toHaveBeenCalledTimes(2);
        expect(await statusesOf(harness)).toEqual([]);
    });
});

describe('what the phone shows of each point', () => {
    it('tells the state of each part, and no server id before the server made the point', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        await recordFullPoint(harness, {finish: false});

        expect(await statusesOf(harness)).toEqual([
            {
                point_id: 'point-1',
                server_id: null,
                location: {state: 'waiting'},
                media: {file: 'stored://1-file:///photo.jpg', state: {state: 'waiting'}},
                answers: [{question_id: 'condition', state: {state: 'waiting'}}],
            },
        ]);
    });

    it('tells which parts were sent, and the id the server made', async () => {
        const harness = await startHarness();
        harness.api.attachMedia.mockResolvedValue(NOT_REACHED);

        await recordFullPoint(harness, {finish: false});
        await idle(harness);

        const [status] = await statusesOf(harness);
        expect(status.server_id).toBe('server-1');
        expect(status.location).toEqual({state: 'sent'});
        expect(status.media?.state).toEqual({state: 'waiting'});
        expect(status.answers).toEqual([{question_id: 'condition', state: {state: 'waiting'}}]);
    });

    it('has no media for a point without it', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        await recordFullPoint(harness, {media: false, answers: false, finish: false});

        expect((await statusesOf(harness))[0]).toMatchObject({media: null, answers: []});
    });

    it('lists the points of one map, the oldest first, and none of the others', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addMap(harness.storage, 'map-2');

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, {...LOCATION, point_id: 'first'});
            await harness.points.createPoint(db, {...LOCATION, point_id: 'other-map', map_id: 'map-2'});
            await harness.points.createPoint(db, {...LOCATION, point_id: 'second'});
        });

        expect((await statusesOf(harness)).map((status) => status.point_id)).toEqual(['first', 'second']);
        expect((await statusesOf(harness, 'map-2')).map((status) => status.point_id)).toEqual(['other-map']);
    });
});

describe('how many points are pending', () => {
    it('counts the points of a map that are still on the phone, and not the delivered ones nor those of other maps', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addMap(harness.storage, 'map-2');
        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, {...LOCATION, point_id: 'first'});
            await harness.points.createPoint(db, {...LOCATION, point_id: 'second'});
            await harness.points.createPoint(db, {...LOCATION, point_id: 'elsewhere', map_id: 'map-2'});
        });

        expect(await harness.storage.read((db) => harness.points.pendingCount(db, 'map-1'))).toBe(2);

        harness.online.value = true;
        await inTransaction(harness, (db) => harness.points.finish(db, 'first'));
        harness.points.reconnected();
        await idle(harness);

        expect(await harness.storage.read((db) => harness.points.pendingCount(db, 'map-1'))).toBe(1);
    });
});

describe('a point that was delivered', () => {
    it('leaves the phone with its copy of the media, and tells it was delivered with its server id', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness);
        await idle(harness);

        expect(await statusesOf(harness)).toEqual([]);
        expect(harness.stored.size).toBe(0);
        expect(harness.events).toEqual([
            {kind: 'delivered', point_id: 'point-1', map_id: 'map-1', server_id: 'server-1'},
        ]);
    });

    it('leaves no row of it behind in the table of points', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness);
        await idle(harness);

        expect(await harness.storage.read((db) => db.all('SELECT id FROM points'))).toEqual([]);
    });

    it('stays while the mapper may still add answers', async () => {
        const harness = await startHarness();

        await recordFullPoint(harness, {finish: false});
        await idle(harness);

        expect((await statusesOf(harness)).map((status) => status.point_id)).toEqual(['point-1']);
        expect(harness.events).toEqual([]);
        expect(harness.stored.size).toBe(1);
    });

    it('is told to the listeners in the same transaction that marked the last operation', async () => {
        const harness = await startHarness();
        await harness.storage.transaction((db) => db.run('CREATE TABLE seen (point_id TEXT)'));
        harness.points.onEvent(async (db, event) => {
            await db.run('INSERT INTO seen (point_id) VALUES (?)', [event.point_id]);
        });

        await recordFullPoint(harness);
        await idle(harness);

        expect(await harness.storage.read((db) => db.all('SELECT point_id FROM seen'))).toEqual([{point_id: 'point-1'}]);
    });

    it('stops telling a listener that was removed', async () => {
        const harness = await startHarness();
        const listener = jest.fn(async () => undefined);
        const remove = harness.points.onEvent(listener);
        remove();

        await recordFullPoint(harness);
        await idle(harness);

        expect(listener).not.toHaveBeenCalled();
    });
});

describe('a point the server rejected', () => {
    it('sends nothing else of it, shows the reason, and tells that it was rejected', async () => {
        const harness = await startHarness();
        harness.api.createPoint.mockResolvedValue({kind: 'rejected', reason: 'not_authorized'});

        await recordFullPoint(harness);
        await idle(harness);

        expect(harness.api.attachMedia).not.toHaveBeenCalled();
        expect(harness.api.answer).not.toHaveBeenCalled();
        expect((await statusesOf(harness))[0].location).toEqual({state: 'rejected', reason: 'not_authorized'});
        expect(harness.events).toEqual([
            {kind: 'point_rejected', point_id: 'point-1', map_id: 'map-1', reason: 'not_authorized'},
        ]);
    });

    it('stays, with its copy of the media, until the mapper removes it', async () => {
        const harness = await startHarness();
        harness.api.createPoint.mockResolvedValue({kind: 'rejected', reason: 'not_authorized'});
        await recordFullPoint(harness);
        await idle(harness);
        expect(harness.stored.size).toBe(1);

        await inTransaction(harness, (db) => harness.points.remove(db, 'point-1'));
        await idle(harness);

        expect(await statusesOf(harness)).toEqual([]);
        expect(harness.stored.size).toBe(0);
    });
});

describe('a media the server rejected', () => {
    it('keeps its reason, the answers are still sent, and the point stays until the mapper removes it', async () => {
        const harness = await startHarness();
        harness.api.attachMedia.mockResolvedValue({kind: 'rejected', reason: 'unsupported_media_type'});

        await recordFullPoint(harness);
        await idle(harness);

        const [status] = await statusesOf(harness);
        expect(status.media?.state).toEqual({state: 'rejected', reason: 'unsupported_media_type'});
        expect(status.answers).toEqual([{question_id: 'condition', state: {state: 'sent'}}]);
        expect(harness.events).toEqual([]);
    });

    it('is taken as sent when the server already has the media of that point', async () => {
        const harness = await startHarness();
        harness.api.attachMedia.mockResolvedValue({kind: 'rejected', reason: 'media_already_attached'});

        await recordFullPoint(harness);
        await idle(harness);

        expect(await statusesOf(harness)).toEqual([]);
        expect(harness.events.map((event) => event.kind)).toEqual(['delivered']);
    });
});

describe('an answer the server rejected', () => {
    it('shows that it could not be saved, and the other answers are still sent', async () => {
        const harness = await startHarness();
        harness.api.answer.mockResolvedValueOnce({kind: 'rejected', reason: 'invalid_answer'});

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.recordAnswer(db, ANSWER);
            await harness.points.recordAnswer(db, {...ANSWER, question_id: 'comment'});
        });
        await idle(harness);

        expect((await statusesOf(harness))[0].answers).toEqual([
            {question_id: 'condition', state: {state: 'rejected', reason: 'invalid_answer'}},
            {question_id: 'comment', state: {state: 'sent'}},
        ]);
        expect(harness.events).toEqual([]);
    });

    it('tells that the survey was turned off, when that is the reason', async () => {
        const harness = await startHarness();
        harness.api.answer.mockResolvedValue({kind: 'rejected', reason: 'survey_closed'});

        await recordFullPoint(harness, {media: false, finish: false});
        await idle(harness);

        expect(harness.events).toEqual([{kind: 'survey_closed', point_id: 'point-1', map_id: 'map-1'}]);
    });
});

describe('a point that gets stuck', () => {
    it('shows it stuck, still sends the other points, and sends it again when the mapper retries', async () => {
        const harness = await startHarness();
        harness.api.createPoint.mockResolvedValueOnce({kind: 'unexpected', detail: 'The server answered 418'});

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.createPoint(db, {...LOCATION, point_id: 'point-2'});
        });
        await idle(harness);

        const [first, second] = await statusesOf(harness);
        expect(first.location).toEqual({state: 'stuck'});
        expect(second.location).toEqual({state: 'sent'});

        await inTransaction(harness, (db) => harness.points.retry(db, 'point-1'));
        await idle(harness);

        expect((await statusesOf(harness))[0].location).toEqual({state: 'sent'});
    });

    it('can be discarded, and then nothing of it is left', async () => {
        const harness = await startHarness();
        harness.api.createPoint.mockResolvedValue({kind: 'unexpected', detail: 'The server answered 418'});
        await recordFullPoint(harness);
        await idle(harness);

        await inTransaction(harness, (db) => harness.points.remove(db, 'point-1'));
        await idle(harness);

        expect(await statusesOf(harness)).toEqual([]);
        expect(harness.stored.size).toBe(0);
    });
});

describe('cancelling the answers', () => {
    it('deletes them on the server after they were sent', async () => {
        const harness = await startHarness();
        const order: string[] = [];
        harness.api.answer.mockImplementation(async () => {
            order.push('answer');

            return data(null);
        });
        harness.api.deleteAnswers.mockImplementation(async () => {
            order.push('delete');

            return data(null);
        });

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.recordAnswer(db, ANSWER);
        });
        await idle(harness);
        await inTransaction(harness, async (db) => {
            await harness.points.cancelAnswers(db, 'point-1');
            await harness.points.finish(db, 'point-1');
        });
        await idle(harness);

        expect(order).toEqual(['answer', 'delete']);
        expect(harness.api.deleteAnswers).toHaveBeenCalledWith('server-1');
    });

    it('deletes them after the ones that were still waiting, so none is left on the server', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        const order: string[] = [];
        harness.api.answer.mockImplementation(async () => {
            order.push('answer');

            return data(null);
        });
        harness.api.deleteAnswers.mockImplementation(async () => {
            order.push('delete');

            return data(null);
        });
        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.recordAnswer(db, ANSWER);
            await harness.points.cancelAnswers(db, 'point-1');
            await harness.points.finish(db, 'point-1');
        });

        harness.online.value = true;
        harness.points.reconnected();
        await idle(harness);

        expect(order).toEqual(['answer', 'delete']);
    });

    it('asks the server for nothing when there was no answer to cancel', async () => {
        const harness = await startHarness();

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.cancelAnswers(db, 'point-1');
            await harness.points.finish(db, 'point-1');
        });
        await idle(harness);

        expect(harness.api.deleteAnswers).not.toHaveBeenCalled();
    });

    it('does not show the deletion as an answer', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        await inTransaction(harness, async (db) => {
            await harness.points.createPoint(db, LOCATION);
            await harness.points.recordAnswer(db, ANSWER);
            await harness.points.cancelAnswers(db, 'point-1');
        });

        expect((await statusesOf(harness))[0].answers).toHaveLength(1);
    });
});

describe('the files of the media', () => {
    it('sweeps the files that no point has, and keeps the ones some point has', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await recordFullPoint(harness, {finish: false});
        harness.stored.add('stored://orphan');

        await harness.points.sweepMedia();

        expect([...harness.stored]).toEqual(['stored://1-file:///photo.jpg']);
    });

    it('sweeps the copy of a media whose transaction was rolled back', async () => {
        const harness = await startHarness();

        await harness.storage
            .transaction(async (db) => {
                await harness.points.createPoint(db, LOCATION);
                await harness.points.attachMedia(db, MEDIA);
                throw new Error('the work failed');
            })
            .catch(() => undefined);
        await harness.points.sweepMedia();

        expect(harness.stored.size).toBe(0);
    });

    it('loses the points of a map when the map is deleted, with their files', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await recordFullPoint(harness, {finish: false});

        await harness.storage.transaction((db) => db.run('DELETE FROM maps WHERE map_id = ?', ['map-1']));
        await harness.points.sweepMedia();

        expect(await statusesOf(harness)).toEqual([]);
        expect(harness.stored.size).toBe(0);
    });
});
