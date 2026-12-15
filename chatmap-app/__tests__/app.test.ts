import {createApp, appModules, type App} from '@/wiring';
import {createCapture} from '@/capture';
import type {MapsEvent} from '@/maps';
import {createStorage} from '@/storage';
import type {Item} from '@/timeline';
import {createFakeFiles, type FakeFiles} from '../test-support/fake-files';
import {createFakeServer, type FakeServer} from '../test-support/fake-server';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';
import {loadBots} from '../test-support/scenarios';

const WITH_SURVEY = loadBots()['with-survey'];
const WITHOUT_SURVEY = loadBots()['without-survey'];

type World = {
    app: App;
    server: FakeServer;
    pointsFiles: FakeFiles;
    unusedFiles: FakeFiles;
    clock: {value: number};
    mapEvents: MapsEvent[];
};

const GRANTED = {granted: true, can_ask_again: true};

async function startWorld(): Promise<World> {
    const server = createFakeServer();
    const clock = {value: Date.parse('2026-05-01T12:00:00Z')};
    const pointsFiles = createFakeFiles('points');
    const unusedFiles = createFakeFiles('unused');
    const storage = await createStorage(openNodeSqliteDriver(), appModules());
    let ids = 0;

    const app = createApp({
        storage,
        api: {
            baseUrl: 'https://api.test',
            secret: async () => 'the-secret',
            fetch: server.fetch,
            uploadFetch: server.fetch,
            openFile: () => new Blob(['bytes'], {type: 'image/jpeg'}),
        },
        pointsFiles,
        unusedFiles,
        capture: createCapture({
            camera: {get: async () => GRANTED, request: async () => GRANTED},
            microphone: {get: async () => GRANTED, request: async () => GRANTED},
            openSettings: async () => undefined,
            deleteFile: async () => undefined,
        }),
        now: () => clock.value,
        newId: () => {
            ids += 1;

            return `point-${ids}`;
        },
        log: () => undefined,
    });
    const mapEvents: MapsEvent[] = [];
    app.maps.onEvent(async (_db, event) => {
        mapEvents.push(event);
    });

    return {app, server, pointsFiles, unusedFiles, clock, mapEvents};
}

async function settle(world: World) {
    for (let turn = 0; turn < 4; turn += 1) {
        await jest.advanceTimersByTimeAsync(0);
        await world.app.whenIdle();
    }
}

async function joinTheMap(world: World, bot = WITH_SURVEY as typeof WITH_SURVEY | null) {
    world.server.invitations.set('token-1', {map_id: 'map-1', map_name: 'Trees', bot});

    return world.app.maps.join('token-1', 'Ana');
}

async function chatOf(world: World, mapId = 'map-1') {
    return world.app.storage.read((db) => world.app.mapping.view(db, mapId));
}

async function itemsOf(world: World, mapId = 'map-1'): Promise<Item[]> {
    return (await chatOf(world, mapId)).items;
}

async function pendingStatuses(world: World, mapId = 'map-1') {
    return world.app.storage.read((db) => world.app.points.statuses(db, mapId));
}

const location = {type: 'location', latitude: -34.6, longitude: -58.38} as const;
const photo = {type: 'media', media: 'photo', file: 'file:///photo.jpg'} as const;

async function recordWholePoint(world: World) {
    const {mapping} = world.app;
    await mapping.send('map-1', {type: 'text', text: 'hello'});
    await mapping.send('map-1', location);
    await mapping.send('map-1', photo);
    await mapping.send('map-1', {type: 'choose_option', question_id: 'condition', option_number: 2});
    await mapping.send('map-1', {type: 'text', text: 'near the river'});
}

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('joining a map', () => {
    it('adds the map from an invitation, with its bot, so the chat can be used at once', async () => {
        const world = await startWorld();

        const outcome = await joinTheMap(world);

        expect(outcome).toEqual({kind: 'joined', map: {map_id: 'map-1', map_name: 'Trees'}});
        expect((await world.app.storage.read((db) => world.app.maps.list(db))).maps).toEqual([
            {map_id: 'map-1', map_name: 'Trees', nickname: 'Ana'},
        ]);
        expect((await chatOf(world)).status).toBe('ready');
    });

    it('is told the invitation is not valid when the server does not know it', async () => {
        const world = await startWorld();

        expect(await world.app.maps.join('unknown', 'Ana')).toEqual({kind: 'invalid_invitation'});
    });
});

describe('a point made with the bot', () => {
    it('reaches the server whole, in order, and the chat keeps it with its checks', async () => {
        const world = await startWorld();
        await joinTheMap(world);

        await recordWholePoint(world);
        await settle(world);

        const [point] = world.server.points;
        expect(point).toMatchObject({map_id: 'map-1', latitude: -34.6, longitude: -58.38});
        expect(point.media).not.toBeNull();
        expect(point.answers.map((answer) => [answer.question_id, answer.answer, answer.option_number])).toEqual([
            ['condition', 'Bad', 2],
            ['comment', 'near the river', null],
        ]);
        expect(world.server.requests.filter((route) => route.startsWith('POST /v2/points'))).toEqual([
            'POST /v2/points',
            'POST /v2/points/:id/media',
            'POST /v2/points/:id/survey-answers',
            'POST /v2/points/:id/survey-answers',
        ]);

        expect(await pendingStatuses(world)).toEqual([]);
        expect(world.pointsFiles.all.size).toBe(0);
        const marks = (await itemsOf(world)).flatMap((item) => ('mark' in item ? [item.mark.state] : []));
        expect(marks).toEqual(['sent', 'sent', 'sent', 'sent']);
    });

    it('is not shown twice once the history of the server brings it', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        await world.app.mapping.open('map-1');

        await recordWholePoint(world);
        await settle(world);
        await jest.advanceTimersByTimeAsync(1000);
        await settle(world);

        expect(world.server.requests).toContain('GET /v2/maps/:id/points');
        const items = await itemsOf(world);
        expect(items.filter((item) => item.kind === 'user_location')).toHaveLength(1);
        expect(items.map((item) => item.key).filter((key) => key.startsWith('history:'))).toEqual([]);
    });

    it('shows the photo from the server, once the copy of the phone is gone', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        await world.app.mapping.open('map-1');

        await recordWholePoint(world);
        await settle(world);
        await jest.advanceTimersByTimeAsync(1000);
        await settle(world);

        const media = (await itemsOf(world)).filter((item) => item.kind === 'user_media');
        expect(media).toMatchObject([{source: {from: 'server', media_id: 'media-server-1'}}]);
    });

    it('goes on with the same step after the app is closed and opened again', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        await world.app.mapping.send('map-1', {type: 'text', text: 'hello'});
        await world.app.mapping.send('map-1', location);
        await settle(world);

        const again = await chatOf(world);

        expect(again.allowed.sort()).toEqual(['location', 'media', 'skip_media', 'text']);
        expect(world.server.points).toHaveLength(1);
    });
});

describe('a map without a bot', () => {
    it('sends the point with the location and the media, with no messages', async () => {
        const world = await startWorld();
        await joinTheMap(world, null);

        await world.app.mapping.send('map-1', location);
        await world.app.mapping.send('map-1', photo);
        await settle(world);

        expect(world.server.points).toHaveLength(1);
        expect(world.server.points[0].media).not.toBeNull();
        expect((await itemsOf(world)).map((item) => item.kind)).toEqual(['user_location', 'user_media']);
    });
});

describe('what the wiring joins', () => {
    it('gives the clock of the platform to the list of maps', async () => {
        const world = await startWorld();

        await joinTheMap(world);

        expect((await world.app.storage.read((db) => world.app.maps.list(db))).refreshed_at).toBe(world.clock.value);
    });

    it('makes the application offline after two requests that got no answer, and online after one that did', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.down.value = true;

        await world.app.maps.refresh();
        await world.app.maps.refresh();
        await settle(world);
        expect(world.app.connectivity.online()).toBe(false);

        world.server.down.value = false;
        await world.app.maps.refresh();

        expect(world.app.connectivity.online()).toBe(true);
    });

    it('waits for what the start does in the background, even when the server is slow', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.maps[0].map_name = 'Renamed';
        let release: () => void = () => undefined;
        world.server.hold.current = new Promise<void>((resolve) => {
            release = resolve;
        });

        const stop = world.app.start();
        let idle = false;
        const waiting = world.app.whenIdle().then(() => {
            idle = true;
        });
        await jest.advanceTimersByTimeAsync(0);
        expect(idle).toBe(false);

        world.server.hold.current = null;
        release();
        await waiting;
        stop();

        expect((await world.app.storage.read((db) => world.app.maps.list(db))).maps[0].map_name).toBe('Renamed');
    });

    it('sweeps the files of the points that nothing refers to, when it starts', async () => {
        const world = await startWorld();
        world.pointsFiles.all.add('points://orphan');

        const stop = world.app.start();
        await settle(world);
        stop();

        expect(world.pointsFiles.all.size).toBe(0);
    });
});

describe('without a connection', () => {
    it('keeps the point waiting, and sends everything in order when the connection comes back', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.app.start();
        world.app.connectivity.start();
        await settle(world);
        world.server.down.value = true;

        await recordWholePoint(world);
        await settle(world);
        expect(world.server.points).toEqual([]);
        expect((await pendingStatuses(world))[0].location).toEqual({state: 'waiting'});

        world.server.down.value = false;
        await jest.advanceTimersByTimeAsync(120000);
        await settle(world);

        expect(world.server.points).toHaveLength(1);
        expect(world.server.points[0].answers).toHaveLength(2);
        expect(await pendingStatuses(world)).toEqual([]);
    });

    it('refreshes the maps before it sends what was waiting', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.app.start();
        world.app.connectivity.start();
        await settle(world);
        world.server.down.value = true;
        await jest.advanceTimersByTimeAsync(40000);
        expect(world.app.connectivity.online()).toBe(false);
        await recordWholePoint(world);
        await settle(world);
        const before = world.server.requests.length;

        world.server.down.value = false;
        await jest.advanceTimersByTimeAsync(120000);
        await settle(world);

        const after = world.server.requests.slice(before);
        expect(after.indexOf('GET /v2/maps')).toBeGreaterThanOrEqual(0);
        expect(after.indexOf('GET /v2/maps')).toBeLessThan(after.indexOf('POST /v2/points'));
    });

    it('never sends a point of a map the mapper lost while there was no connection', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.app.start();
        world.app.connectivity.start();
        await settle(world);
        world.server.down.value = true;
        await jest.advanceTimersByTimeAsync(40000);
        expect(world.app.connectivity.online()).toBe(false);
        await recordWholePoint(world);
        await settle(world);
        const before = world.server.requests.length;

        world.server.maps = [];
        world.server.down.value = false;
        await jest.advanceTimersByTimeAsync(120000);
        await settle(world);

        const after = world.server.requests.slice(before);
        expect(after).toContain('GET /v2/maps');
        expect(after).not.toContain('POST /v2/points');
        expect(world.mapEvents).toEqual([{kind: 'removed', map_id: 'map-1', map_name: 'Trees', discarded: 1}]);
    });

    it('brings the history that was missed when the connection comes back', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.app.start();
        world.app.connectivity.start();
        await world.app.mapping.open('map-1');
        await settle(world);
        world.server.down.value = true;
        await jest.advanceTimersByTimeAsync(40000);
        expect(world.app.connectivity.online()).toBe(false);

        world.server.points.push({
            id: 'made-elsewhere',
            map_id: 'map-1',
            latitude: 1,
            longitude: 1,
            time: '2026-04-01T00:00:00Z',
            media: null,
            answers: [],
        });
        world.server.down.value = false;
        await jest.advanceTimersByTimeAsync(120000);
        await settle(world);

        expect((await itemsOf(world)).map((item) => item.key)).toContain('history:made-elsewhere:location');
    });

    it('does not do anything on a reconnection after it was stopped', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        const stop = world.app.start();
        await settle(world);
        stop();
        world.app.connectivity.start();
        await settle(world);
        world.server.down.value = true;
        await jest.advanceTimersByTimeAsync(40000);
        expect(world.app.connectivity.online()).toBe(false);
        world.server.down.value = false;
        const before = world.server.requests.filter((route) => route === 'GET /v2/maps').length;

        await jest.advanceTimersByTimeAsync(120000);
        await settle(world);

        expect(world.server.requests.filter((route) => route === 'GET /v2/maps')).toHaveLength(before);
    });
});

describe('what the server rejects', () => {
    it('shows the reason on the point, ends the conversation, and removes the point when dismissed', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.createPoint = {status: 403, code: 'not_authorized'};

        await world.app.mapping.send('map-1', {type: 'text', text: 'hello'});
        await world.app.mapping.send('map-1', location);
        await settle(world);

        expect((await pendingStatuses(world))[0].location).toEqual({state: 'rejected', reason: 'not_authorized'});
        expect((await chatOf(world)).allowed.sort()).toEqual(['location', 'media', 'text']);
        const rejected = (await itemsOf(world)).find((item) => item.kind === 'user_location');
        expect(rejected).toMatchObject({mark: {state: 'rejected', reason: 'not_authorized', actions: ['dismiss']}});

        await world.app.mapping.dismiss('map-1', 'point-1');
        await settle(world);

        expect(await pendingStatuses(world)).toEqual([]);
        expect((await itemsOf(world)).map((item) => item.kind)).toEqual(['user_text', 'bot_text', 'bot_text', 'bot_text']);
    });

    it('turns the survey off for the map when the server says it was turned off', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.answer = {status: 409, code: 'survey_closed'};

        await recordWholePoint(world);
        await settle(world);

        expect(await world.app.storage.read((db) => world.app.maps.configuration(db, 'map-1'))).toEqual({
            ready: true,
            bot: null,
        });
        expect((await chatOf(world)).allowed).toEqual(['location']);
    });

    it('brings the bot back at the next refresh, when the owner has turned it on again', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.answer = {status: 409, code: 'survey_closed'};
        await recordWholePoint(world);
        await settle(world);
        world.server.failures.answer = null;

        await world.app.maps.refresh();

        expect(await world.app.storage.read((db) => world.app.maps.configuration(db, 'map-1'))).toEqual({
            ready: true,
            bot: WITH_SURVEY,
        });
    });

    it('stops asking the survey when the owner turns the bot off, if the point does not exist yet', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        await world.app.mapping.send('map-1', {type: 'text', text: 'hello'});

        world.server.maps[0].bot = null;
        await world.app.maps.refresh();

        expect((await chatOf(world)).allowed).toEqual(['location']);
    });

    it('lets a point that was waiting for its media finish without a bot, when the bot is turned on', async () => {
        const world = await startWorld();
        await joinTheMap(world, null);
        await world.app.mapping.send('map-1', location);

        world.server.maps[0].bot = WITHOUT_SURVEY;
        await world.app.maps.refresh();
        await world.app.mapping.send('map-1', photo);
        await settle(world);

        expect(world.server.points).toHaveLength(1);
        expect(world.server.points[0].media).not.toBeNull();
    });
});

describe('a map the mapper loses', () => {
    it('disappears with its pending points, and says how many were not sent', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.createPoint = {status: 500};
        await recordWholePoint(world);
        await settle(world);
        expect(await pendingStatuses(world)).toHaveLength(1);

        world.server.maps = [];
        await world.app.maps.refresh();

        expect(world.mapEvents).toEqual([{kind: 'removed', map_id: 'map-1', map_name: 'Trees', discarded: 1}]);
        expect((await world.app.storage.read((db) => world.app.maps.list(db))).maps).toEqual([]);
        expect(await pendingStatuses(world)).toEqual([]);
        expect(await itemsOf(world)).toEqual([]);
    });

    it('is noticed when the history says the mapper has no access, and the list is refreshed', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        const before = world.server.requests.filter((route) => route === 'GET /v2/maps').length;
        world.server.maps = [];

        await world.app.mapping.open('map-1');
        await settle(world);

        expect(world.server.requests.filter((route) => route === 'GET /v2/maps').length).toBeGreaterThan(before);
        expect((await world.app.storage.read((db) => world.app.maps.list(db))).maps).toEqual([]);
    });
});

describe('the history of the server', () => {
    function fillTheServer(world: World, total: number) {
        for (let number = 1; number <= total; number += 1) {
            world.server.points.push({
                id: `old-${number}`,
                map_id: 'map-1',
                latitude: number,
                longitude: number,
                time: new Date(Date.parse('2026-04-01T00:00:00Z') + number * 60000).toISOString(),
                media: null,
                answers: [],
            });
        }
    }

    it('shows ten points before the conversation, and ten more when the mapper asks', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        fillTheServer(world, 25);

        await world.app.mapping.open('map-1');
        await settle(world);
        const first = await itemsOf(world);
        expect(first.filter((item) => item.key.endsWith(':location'))).toHaveLength(10);
        expect(first[0]).toMatchObject({kind: 'notice', notice: 'load_more'});

        await world.app.mapping.loadMore('map-1');
        await settle(world);
        expect((await itemsOf(world)).filter((item) => item.key.endsWith(':location'))).toHaveLength(20);
    });

    it('says it is not available without a connection when there is nothing else to show', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.app.connectivity.start();
        await settle(world);
        world.server.down.value = true;
        await jest.advanceTimersByTimeAsync(40000);
        expect(world.app.connectivity.online()).toBe(false);

        await world.app.mapping.open('map-1');

        expect((await itemsOf(world)).map((item) => (item.kind === 'notice' ? item.notice : item.kind))).toEqual(['history_offline']);
    });
});

describe('starting the app', () => {
    it('deletes the conversations that are old and the files nothing refers to', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        await world.app.mapping.send('map-1', {type: 'media', media: 'photo', file: 'file:///unused.jpg'});
        world.unusedFiles.all.add('unused://orphan');
        world.clock.value += 31 * 24 * 60 * 60 * 1000;

        const stop = world.app.start();
        await settle(world);
        stop();

        expect(await itemsOf(world)).toEqual([]);
        expect(world.unusedFiles.all.size).toBe(0);
    });

    it('wakes up the sending of what was waiting, and refreshes the maps', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.createPoint = {status: 500};
        await world.app.mapping.send('map-1', {type: 'text', text: 'hello'});
        await world.app.mapping.send('map-1', location);
        await settle(world);
        world.server.failures.createPoint = null;
        const before = world.server.requests.filter((route) => route === 'GET /v2/maps').length;

        const stop = world.app.start();
        await settle(world);
        stop();

        expect(world.server.points).toHaveLength(1);
        expect(world.server.requests.filter((route) => route === 'GET /v2/maps').length).toBe(before + 1);
    });

    it('sends what was waiting when the app comes back to the front', async () => {
        const world = await startWorld();
        await joinTheMap(world);
        world.server.failures.createPoint = {status: 500};
        await world.app.mapping.send('map-1', {type: 'text', text: 'hello'});
        await world.app.mapping.send('map-1', location);
        await settle(world);
        world.server.failures.createPoint = null;

        world.app.wake();
        await settle(world);

        expect(world.server.points).toHaveLength(1);
    });
});
