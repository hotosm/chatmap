import type {ApiClient, ContributedMap, Result} from '@/api';
import type {Bot} from '@/conversation';
import {createMaps, mapsModule, parseInvitation, type Maps, type MapsEvent} from '@/maps';
import {createStorage, type Storage} from '@/storage';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

const MODULES = [mapsModule(), {module: 'children', steps: ['CREATE TABLE children (id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps (map_id) ON DELETE CASCADE)']}];

const BOT: Bot = {
    start: 'Hi',
    location: {prompt: 'Where?', error_message: 'Send a location'},
    media: {prompt: 'Photo?', error_message: 'Send a photo'},
    end: 'Thanks',
    max_attempts: {max_attempts_quantity: 3, notify_message: 'Too many', to_restart: 'Again', to_cancel: 'Cancel'},
    survey_questions: [],
};

type Api = Pick<ApiClient, 'maps' | 'join'>;

type Harness = {
    storage: Storage;
    maps: Maps;
    api: {maps: jest.Mock<ReturnType<Api['maps']>, []>; join: jest.Mock<ReturnType<Api['join']>, Parameters<Api['join']>>};
    events: MapsEvent[];
    clock: {value: number};
};

function data<T>(value: T): Result<T> {
    return {kind: 'data', data: value};
}

function contributed(mapId: string, changes: Partial<ContributedMap> = {}): ContributedMap {
    return {map_id: mapId, map_name: `Map ${mapId}`, nickname: 'Ana', bot: null, ...changes};
}

async function startHarness(listOnServer: ContributedMap[] = []): Promise<Harness> {
    const storage = await createStorage(openNodeSqliteDriver(), MODULES);
    const clock = {value: 1000};
    const events: MapsEvent[] = [];

    const api: Harness['api'] = {
        maps: jest.fn<ReturnType<Api['maps']>, []>(async () => data(listOnServer)),
        join: jest.fn<ReturnType<Api['join']>, Parameters<Api['join']>>(async () =>
            data({created: true, map_id: 'map-1', map_name: 'Trees'}),
        ),
    };

    const maps = createMaps({
        storage,
        api,
        now: () => clock.value,
        pendingPoints: async (db, mapId) => {
            const row = await db.first<{total: number}>('SELECT COUNT(*) AS total FROM children WHERE map_id = ?', [mapId]);

            return row?.total ?? 0;
        },
    });
    maps.onEvent(async (_db, event) => {
        events.push(event);
    });

    return {storage, maps, api, events, clock};
}

function cannotReachTheServer(harness: Harness) {
    harness.api.maps.mockResolvedValue({kind: 'failure'});
}

async function listOf(harness: Harness) {
    return harness.storage.read((db) => harness.maps.list(db));
}

async function configurationOf(harness: Harness, mapId: string) {
    return harness.storage.read((db) => harness.maps.configuration(db, mapId));
}

describe('an invitation', () => {
    it.each([
        ['a link', 'hot-chatmap://join?token=abc_DEF-123', 'abc_DEF-123'],
        ['a link with spaces around it, as a scanner may give it', '  hot-chatmap://join?token=abc  \n', 'abc'],
    ])('gives the token of %s', (_description, text, token) => {
        expect(parseInvitation(text)).toBe(token);
    });

    it.each([
        ['a link of another app', 'https://example.com/join?token=abc'],
        ['a link without a token', 'hot-chatmap://join'],
        ['a link with an empty token', 'hot-chatmap://join?token='],
        ['a token with characters it cannot have', 'hot-chatmap://join?token=a b'],
        ['a link with more than the token', 'hot-chatmap://join?token=abc&x=1'],
        ['any other text', 'hello'],
        ['nothing', ''],
    ])('gives nothing for %s', (_description, text) => {
        expect(parseInvitation(text)).toBeNull();
    });
});

describe('the list of maps', () => {
    it('is empty before the first refresh, and has no date', async () => {
        const harness = await startHarness();

        expect(await listOf(harness)).toEqual({maps: [], refreshed_at: null});
    });

    it('keeps what the server says, in the order it says it, and when it was asked', async () => {
        const harness = await startHarness([contributed('b'), contributed('a', {map_name: null, nickname: 'Bea'})]);

        expect(await harness.maps.refresh()).toBe('refreshed');

        expect(await listOf(harness)).toEqual({
            maps: [
                {map_id: 'b', map_name: 'Map b', nickname: 'Ana'},
                {map_id: 'a', map_name: null, nickname: 'Bea'},
            ],
            refreshed_at: 1000,
        });
    });

    it('is updated by the next refresh: new names, a new order, and the new maps', async () => {
        const harness = await startHarness([contributed('a'), contributed('b')]);
        await harness.maps.refresh();

        harness.api.maps.mockResolvedValue(data([contributed('c'), contributed('b', {map_name: 'Renamed'}), contributed('a')]));
        harness.clock.value = 2000;
        await harness.maps.refresh();

        expect(await listOf(harness)).toEqual({
            maps: [
                {map_id: 'c', map_name: 'Map c', nickname: 'Ana'},
                {map_id: 'b', map_name: 'Renamed', nickname: 'Ana'},
                {map_id: 'a', map_name: 'Map a', nickname: 'Ana'},
            ],
            refreshed_at: 2000,
        });
    });

    it('keeps the last copy, and its date, when the server cannot be reached', async () => {
        const harness = await startHarness([contributed('a')]);
        await harness.maps.refresh();

        harness.api.maps.mockResolvedValue({kind: 'failure'});
        harness.clock.value = 2000;

        expect(await harness.maps.refresh()).toBe('unreachable');
        expect(await listOf(harness)).toEqual({maps: [{map_id: 'a', map_name: 'Map a', nickname: 'Ana'}], refreshed_at: 1000});
    });

    it('keeps the last copy when the server answers something nobody expected', async () => {
        const harness = await startHarness([contributed('a')]);
        await harness.maps.refresh();

        harness.api.maps.mockResolvedValue({kind: 'unexpected', detail: 'The server answered 418'});

        expect(await harness.maps.refresh()).toBe('unexpected');
        expect((await listOf(harness)).maps).toHaveLength(1);
    });

    it('asks the server once for refreshes that are asked for together', async () => {
        const harness = await startHarness([contributed('a')]);

        const outcomes = await Promise.all([harness.maps.refresh(), harness.maps.refresh(), harness.maps.refresh()]);

        expect(outcomes).toEqual(['refreshed', 'refreshed', 'refreshed']);
        expect(harness.api.maps).toHaveBeenCalledTimes(1);
    });

    it('asks again for a refresh that comes after the last one ended', async () => {
        const harness = await startHarness([contributed('a')]);

        await harness.maps.refresh();
        await harness.maps.refresh();

        expect(harness.api.maps).toHaveBeenCalledTimes(2);
    });
});

describe('a map the mapper lost', () => {
    async function withChildren(harness: Harness, mapId: string, total = 1) {
        await harness.storage.transaction(async (db) => {
            for (let index = 0; index < total; index += 1) {
                await db.run('INSERT INTO children (id, map_id) VALUES (?, ?)', [`child-${index}-of-${mapId}`, mapId]);
            }
        });
    }

    it('disappears from the list, and everything that depends on it is deleted with it', async () => {
        const harness = await startHarness([contributed('a'), contributed('b')]);
        await harness.maps.refresh();
        await withChildren(harness, 'a');
        await withChildren(harness, 'b');

        harness.api.maps.mockResolvedValue(data([contributed('b')]));
        await harness.maps.refresh();

        expect((await listOf(harness)).maps.map((map) => map.map_id)).toEqual(['b']);
        expect(await harness.storage.read((db) => db.all('SELECT id FROM children'))).toEqual([{id: 'child-0-of-b'}]);
    });

    it('is told with its name and how many pending points were not sent', async () => {
        const harness = await startHarness([contributed('a'), contributed('b', {map_name: null})]);
        await harness.maps.refresh();
        await withChildren(harness, 'a', 2);

        harness.api.maps.mockResolvedValue(data([]));
        await harness.maps.refresh();

        expect(harness.events).toEqual([
            {kind: 'removed', map_id: 'a', map_name: 'Map a', discarded: 2},
            {kind: 'removed', map_id: 'b', map_name: null, discarded: 0},
        ]);
    });

    it('is told in the same transaction that deleted it, when the pending points are still counted', async () => {
        const harness = await startHarness([contributed('a')]);
        await harness.maps.refresh();
        const seen: string[] = [];
        harness.maps.onEvent(async (db) => {
            const row = await db.first('SELECT map_id FROM maps WHERE map_id = ?', ['a']);
            seen.push(row === null ? 'already deleted' : 'still there');
        });

        harness.api.maps.mockResolvedValue(data([]));
        await harness.maps.refresh();

        expect(seen).toEqual(['already deleted']);
    });

    it('is not told about when the server could not be reached', async () => {
        const harness = await startHarness([contributed('a')]);
        await harness.maps.refresh();

        harness.api.maps.mockResolvedValue({kind: 'failure'});
        await harness.maps.refresh();

        expect(harness.events).toEqual([]);
    });
});

describe('the configuration of a map', () => {
    it('is unknown for a map that is not there', async () => {
        const harness = await startHarness();

        expect(await configurationOf(harness, 'missing')).toBeNull();
    });

    it('has the bot of the map, or none, once the list was refreshed', async () => {
        const harness = await startHarness([contributed('with-bot', {bot: BOT}), contributed('without-bot')]);

        await harness.maps.refresh();

        expect(await configurationOf(harness, 'with-bot')).toEqual({ready: true, bot: BOT});
        expect(await configurationOf(harness, 'without-bot')).toEqual({ready: true, bot: null});
    });

    it('is updated when the owner changes the bot', async () => {
        const harness = await startHarness([contributed('a', {bot: BOT})]);
        await harness.maps.refresh();

        const changed = {...BOT, end: 'Bye'};
        harness.api.maps.mockResolvedValue(data([contributed('a', {bot: changed})]));
        await harness.maps.refresh();

        expect(await configurationOf(harness, 'a')).toEqual({ready: true, bot: changed});
    });

    it('tells when the bot of a map was turned off, and not when it was not on', async () => {
        const harness = await startHarness([contributed('on', {bot: BOT}), contributed('off'), contributed('still', {bot: BOT})]);
        await harness.maps.refresh();

        harness.api.maps.mockResolvedValue(data([contributed('on'), contributed('off'), contributed('still', {bot: BOT})]));
        await harness.maps.refresh();

        expect(harness.events).toEqual([{kind: 'bot_gone', map_id: 'on'}]);
    });

    it('stops having a bot when it is forgotten, until the next refresh brings it', async () => {
        const harness = await startHarness([contributed('a', {bot: BOT})]);
        await harness.maps.refresh();

        await harness.storage.transaction((db) => harness.maps.forgetBot(db, 'a'));
        expect(await configurationOf(harness, 'a')).toEqual({ready: true, bot: null});
        expect(harness.events).toEqual([]);

        await harness.maps.refresh();
        expect(await configurationOf(harness, 'a')).toEqual({ready: true, bot: BOT});
    });

    it('does not tell that the bot was turned off when a refresh finds it was forgotten', async () => {
        const harness = await startHarness([contributed('a', {bot: BOT})]);
        await harness.maps.refresh();
        await harness.storage.transaction((db) => harness.maps.forgetBot(db, 'a'));

        harness.api.maps.mockResolvedValue(data([contributed('a')]));
        await harness.maps.refresh();

        expect(harness.events).toEqual([]);
    });
});

describe('joining a map', () => {
    it('sends the token and the nickname without the spaces around it', async () => {
        const harness = await startHarness();
        cannotReachTheServer(harness);

        await harness.maps.join('the-token', '  Ana  ');

        expect(harness.api.join).toHaveBeenCalledWith({token: 'the-token', nickname: 'Ana'});
    });

    it('adds the map, as the mapper joined it, and tells which one it is', async () => {
        const harness = await startHarness();
        cannotReachTheServer(harness);

        expect(await harness.maps.join('the-token', 'Ana')).toEqual({
            kind: 'joined',
            map: {map_id: 'map-1', map_name: 'Trees'},
        });
        expect((await listOf(harness)).maps).toEqual([{map_id: 'map-1', map_name: 'Trees', nickname: 'Ana'}]);
    });

    it('brings the configuration of the map right after joining, so it can be opened', async () => {
        const harness = await startHarness([contributed('map-1', {map_name: 'Trees', bot: BOT})]);

        await harness.maps.join('the-token', 'Ana');

        expect(await configurationOf(harness, 'map-1')).toEqual({ready: true, bot: BOT});
    });

    it('leaves the map without a configuration when the refresh after joining fails, until a refresh works', async () => {
        const harness = await startHarness([contributed('map-1', {bot: BOT})]);
        harness.api.maps.mockResolvedValueOnce({kind: 'failure'});

        expect((await harness.maps.join('the-token', 'Ana')).kind).toBe('joined');
        expect(await configurationOf(harness, 'map-1')).toEqual({ready: false});

        await harness.maps.refresh();
        expect(await configurationOf(harness, 'map-1')).toEqual({ready: true, bot: BOT});
    });

    it('puts a map joined later after the ones it already has', async () => {
        const harness = await startHarness([contributed('a'), contributed('b')]);
        await harness.maps.refresh();
        cannotReachTheServer(harness);

        await harness.maps.join('the-token', 'Ana');

        expect((await listOf(harness)).maps.map((map) => map.map_id)).toEqual(['a', 'b', 'map-1']);
    });

    it('keeps the nickname the mapper already had on a map they had already joined', async () => {
        const harness = await startHarness([contributed('map-1', {nickname: 'Old name'})]);
        await harness.maps.refresh();
        cannotReachTheServer(harness);
        harness.api.join.mockResolvedValue(data({created: false, map_id: 'map-1', map_name: 'Trees'}));

        expect(await harness.maps.join('the-token', 'New name')).toEqual({
            kind: 'already_member',
            map: {map_id: 'map-1', map_name: 'Trees'},
        });
        expect((await listOf(harness)).maps[0].nickname).toBe('Old name');
    });

    it('adds a map it had not saved when the server says the mapper had already joined it', async () => {
        const harness = await startHarness();
        cannotReachTheServer(harness);
        harness.api.join.mockResolvedValue(data({created: false, map_id: 'map-1', map_name: 'Trees'}));

        await harness.maps.join('the-token', 'Ana');

        expect((await listOf(harness)).maps).toEqual([{map_id: 'map-1', map_name: 'Trees', nickname: 'Ana'}]);
    });

    it.each([
        ['the invitation is no longer valid', {kind: 'rejected', reason: 'invitation_not_found'}, 'invalid_invitation'],
        ['the mapper was removed from the map', {kind: 'rejected', reason: 'contributor_removed'}, 'removed'],
        ['the server cannot be reached', {kind: 'failure'}, 'unreachable'],
        ['the server answers something nobody expected', {kind: 'unexpected', detail: 'x'}, 'unexpected'],
        ['the server refuses for a reason the app does not know', {kind: 'rejected', reason: 'something_else'}, 'unexpected'],
    ] as const)('says so when %s, and saves nothing', async (_description, answer, kind) => {
        const harness = await startHarness();
        harness.api.join.mockResolvedValue(answer);

        expect((await harness.maps.join('the-token', 'Ana')).kind).toBe(kind);
        expect((await listOf(harness)).maps).toEqual([]);
    });

    it('asks for a nickname, without asking the server, when there is only spaces', async () => {
        const harness = await startHarness();

        expect(await harness.maps.join('the-token', '   ')).toEqual({kind: 'nickname_required'});
        expect(harness.api.join).not.toHaveBeenCalled();
    });
});
