import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {
    createOutbox,
    outboxModule,
    type Outbox,
    type Outcome,
    type PerformRequest,
    type RejectedEvent,
    type SettledEvent,
} from '@/points/outbox';
import {createStorage, type Driver, type Storage} from '@/storage';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

const MODULES = [
    {module: 'owners', steps: ['CREATE TABLE owners (id TEXT PRIMARY KEY, note TEXT)']},
    outboxModule('owners', 'id'),
];

const DONE: Outcome = {status: 'done'};

type Harness = {
    storage: Storage;
    outbox: Outbox;
    performed: PerformRequest[];
    settled: SettledEvent[];
    rejected: RejectedEvent[];
    logged: string[];
    online: {value: boolean};
    respond: {current: (request: PerformRequest) => Promise<Outcome> | Outcome};
};

async function startHarness(driver: Driver = openNodeSqliteDriver()): Promise<Harness> {
    const storage = await createStorage(driver, MODULES);
    const performed: PerformRequest[] = [];
    const settled: SettledEvent[] = [];
    const rejected: RejectedEvent[] = [];
    const logged: string[] = [];
    const online = {value: true};
    const respond: Harness['respond'] = {current: () => DONE};

    const outbox = createOutbox({
        storage,
        isOnline: () => online.value,
        log: (message) => logged.push(message),
        perform: async (request) => {
            performed.push(request);

            return respond.current(request);
        },
        onRejected: async (db, event) => {
            rejected.push(event);
            await db.run('UPDATE owners SET note = ? WHERE id = ?', [`rejected ${event.kind}`, event.lane]);
        },
        onSettled: async (db, event) => {
            settled.push(event);
            await db.run('UPDATE owners SET note = ? WHERE id = ?', [`settled ${event.completed}`, event.lane]);
        },
    });

    return {storage, outbox, performed, settled, rejected, logged, online, respond};
}

async function addLane(
    harness: Harness,
    lane: string,
    kinds: string[],
    options: {close?: boolean} = {},
): Promise<void> {
    await harness.storage.transaction(async (db) => {
        await db.run('INSERT INTO owners (id) VALUES (?)', [lane]);

        for (const kind of kinds) {
            await harness.outbox.add(db, lane, {kind, payload: {of: lane, kind}});
        }

        if (options.close ?? true) {
            await harness.outbox.close(db, lane);
        }
    });
}

function kindsPerformed(harness: Harness): string[] {
    return harness.performed.map((request) => `${request.lane}:${request.kind}`);
}

function deferred<T = void>() {
    let release: (value: T) => void = () => undefined;
    const released = new Promise<T>((resolve) => {
        release = resolve;
    });

    return {released, release};
}

async function laneOf(harness: Harness, lane: string) {
    return harness.storage.read((db) => harness.outbox.lane(db, lane));
}

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('sending in order', () => {
    it('sends the operations of a lane in the order they were added, by itself', async () => {
        const harness = await startHarness();

        await addLane(harness, 'point-1', ['location', 'media', 'answer']);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:media', 'point-1:answer']);
    });

    it('gives each operation the values that the ones before it produced', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.kind === 'location' ? {status: 'done', values: {server_id: 'server-1'}} : DONE;

        await addLane(harness, 'point-1', ['location', 'media']);
        await harness.outbox.whenIdle();

        expect(harness.performed.map((request) => request.values)).toEqual([{}, {server_id: 'server-1'}]);
    });

    it('gives the payload that was added, as it was', async () => {
        const harness = await startHarness();

        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();

        expect(harness.performed[0].payload).toEqual({of: 'point-1', kind: 'location'});
    });

    it('finishes the oldest lane before it starts the next one', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location', 'answer']);
        await addLane(harness, 'point-2', ['location']);

        harness.online.value = true;
        harness.outbox.reconnected();
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:answer', 'point-2:location']);
    });

    it('sends one operation at a time', async () => {
        const harness = await startHarness();
        let active = 0;
        let mostAtOnce = 0;
        harness.respond.current = async () => {
            active += 1;
            mostAtOnce = Math.max(mostAtOnce, active);
            await Promise.resolve();
            active -= 1;

            return DONE;
        };

        await addLane(harness, 'point-1', ['location', 'media']);
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        expect(mostAtOnce).toBe(1);
        expect(harness.performed).toHaveLength(3);
    });

    it('sends in the same run what is added while it is sending', async () => {
        const harness = await startHarness();
        const gate = deferred();
        harness.respond.current = async (request) => {
            if (request.lane === 'point-1') {
                await gate.released;
            }

            return DONE;
        };

        await addLane(harness, 'point-1', ['location']);
        await addLane(harness, 'point-2', ['location']);
        gate.release();
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-2:location']);
    });

    it('refuses an operation for a lane whose owner does not exist', async () => {
        const harness = await startHarness();

        await expect(
            harness.storage.transaction((db) => harness.outbox.add(db, 'missing', {kind: 'location', payload: {}})),
        ).rejects.toThrow(/FOREIGN KEY/);
    });

    it('does not send what a transaction that failed added', async () => {
        const harness = await startHarness();

        await harness.storage
            .transaction(async (db) => {
                await db.run('INSERT INTO owners (id) VALUES (?)', ['point-1']);
                await harness.outbox.add(db, 'point-1', {kind: 'location', payload: {}});
                throw new Error('the work failed');
            })
            .catch(() => undefined);
        await harness.outbox.whenIdle();

        expect(harness.performed).toEqual([]);
    });
});

describe('a lane that is delivered', () => {
    it('is cleaned up, and the owner is told in the same transaction that the last operation was marked', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.kind === 'location' ? {status: 'done', values: {server_id: 'server-1'}} : DONE;

        await addLane(harness, 'point-1', ['location', 'answer']);
        await harness.outbox.whenIdle();

        expect(harness.settled).toEqual([{lane: 'point-1', completed: true, values: {server_id: 'server-1'}}]);
        expect(await laneOf(harness, 'point-1')).toBeNull();
        expect(
            await harness.storage.read((db) => db.first('SELECT note FROM owners WHERE id = ?', ['point-1'])),
        ).toEqual({note: 'settled true'});
    });

    it('is not delivered while it is open, even when everything added so far was sent', async () => {
        const harness = await startHarness();

        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        expect(harness.settled).toEqual([]);
        expect((await laneOf(harness, 'point-1'))?.operations.map((operation) => operation.state)).toEqual(['done']);
    });

    it('is delivered as soon as it is closed when everything was already sent', async () => {
        const harness = await startHarness();
        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        await harness.storage.transaction((db) => harness.outbox.close(db, 'point-1'));

        expect(harness.settled).toHaveLength(1);
        expect(await laneOf(harness, 'point-1')).toBeNull();
    });

    it('goes on with the operations added after the first ones were sent', async () => {
        const harness = await startHarness();
        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        await harness.storage.transaction(async (db) => {
            await harness.outbox.add(db, 'point-1', {kind: 'answer', payload: {}});
            await harness.outbox.close(db, 'point-1');
        });
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:answer']);
        expect(harness.settled).toHaveLength(1);
    });
});

describe('a rejection', () => {
    it('keeps its reason, and the operations after it are still sent when it does not end the lane', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.kind === 'media' ? {status: 'rejected', reason: 'unsupported_media_type'} : DONE;

        await addLane(harness, 'point-1', ['location', 'media', 'answer']);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:media', 'point-1:answer']);
        expect(
            (await laneOf(harness, 'point-1'))?.operations.map(({state, reason}) => ({state, reason})),
        ).toEqual([
            {state: 'done', reason: null},
            {state: 'rejected', reason: 'unsupported_media_type'},
            {state: 'done', reason: null},
        ]);
        expect(harness.settled).toEqual([{lane: 'point-1', completed: false, values: {}}]);
    });

    it('keeps the lane until it is removed, and removing it leaves nothing', async () => {
        const harness = await startHarness();
        harness.respond.current = () => ({status: 'rejected', reason: 'survey_closed'});
        await addLane(harness, 'point-1', ['answer']);
        await harness.outbox.whenIdle();

        expect(await laneOf(harness, 'point-1')).not.toBeNull();

        await harness.storage.transaction((db) => harness.outbox.remove(db, 'point-1'));

        expect(await laneOf(harness, 'point-1')).toBeNull();
    });

    it('stops the rest of its lane when it ends the lane, and the other lanes are still sent', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.lane === 'point-1' && request.kind === 'location'
                ? {status: 'rejected', reason: 'not_authorized', ends_lane: true}
                : DONE;

        await addLane(harness, 'point-1', ['location', 'media', 'answer']);
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-2:location']);
        expect((await laneOf(harness, 'point-1'))?.operations.map((operation) => operation.state)).toEqual([
            'rejected',
            'blocked',
            'blocked',
        ]);
    });

    it('settles a lane it ended even when the lane is still open', async () => {
        const harness = await startHarness();
        harness.respond.current = () => ({status: 'rejected', reason: 'not_authorized', ends_lane: true});

        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        expect(harness.settled).toEqual([{lane: 'point-1', completed: false, values: {}}]);
    });
});

describe('telling the owner about a rejection', () => {
    it('gives the kind of the operation, the reason, and whether it ends the lane, in the same transaction', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.kind === 'media' ? {status: 'rejected', reason: 'unsupported_media_type'} : DONE;

        await addLane(harness, 'point-1', ['location', 'media'], {close: false});
        await harness.outbox.whenIdle();

        expect(harness.rejected).toEqual([
            {lane: 'point-1', kind: 'media', reason: 'unsupported_media_type', ends_lane: false},
        ]);
        expect(
            await harness.storage.read((db) => db.first('SELECT note FROM owners WHERE id = ?', ['point-1'])),
        ).toEqual({note: 'rejected media'});
    });

    it('says when the rejection ends the lane', async () => {
        const harness = await startHarness();
        harness.respond.current = () => ({status: 'rejected', reason: 'not_authorized', ends_lane: true});

        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        expect(harness.rejected).toEqual([
            {lane: 'point-1', kind: 'location', reason: 'not_authorized', ends_lane: true},
        ]);
    });

    it('says nothing about what was done, what is to be retried, or what got stuck', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) => {
            if (request.lane === 'point-2') {
                return {status: 'stuck'};
            }

            return DONE;
        };

        await addLane(harness, 'point-1', ['location']);
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        expect(harness.rejected).toEqual([]);
    });

    it('says nothing when the lane was removed while the operation was being sent', async () => {
        const harness = await startHarness();
        const gate = deferred<Outcome>();
        harness.respond.current = () => gate.released;
        await addLane(harness, 'point-1', ['location']);

        await harness.storage.transaction((db) => harness.outbox.remove(db, 'point-1'));
        gate.release({status: 'rejected', reason: 'not_authorized'});
        await harness.outbox.whenIdle();

        expect(harness.rejected).toEqual([]);
    });
});

describe('telling the owner once', () => {
    it('does not tell again when a lane that was ended is closed afterwards', async () => {
        const harness = await startHarness();
        harness.respond.current = () => ({status: 'rejected', reason: 'not_authorized', ends_lane: true});
        await addLane(harness, 'point-1', ['location'], {close: false});
        await harness.outbox.whenIdle();

        await harness.storage.transaction((db) => harness.outbox.close(db, 'point-1'));

        expect(harness.settled).toHaveLength(1);
    });
});

describe('an operation that gets stuck', () => {
    it('stops its lane, and the other lanes are still sent', async () => {
        const harness = await startHarness();
        harness.respond.current = (request) =>
            request.lane === 'point-1' && request.kind === 'media' ? {status: 'stuck'} : DONE;

        await addLane(harness, 'point-1', ['location', 'media', 'answer']);
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:media', 'point-2:location']);
        expect((await laneOf(harness, 'point-1'))?.operations.map((operation) => operation.state)).toEqual([
            'done',
            'stuck',
            'waiting',
        ]);
        expect(harness.settled.map((event) => event.lane)).toEqual(['point-2']);
    });

    it('is stuck too when the work to send it fails with an error', async () => {
        const harness = await startHarness();
        harness.respond.current = () => {
            throw new Error('nobody expected this');
        };

        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();

        expect((await laneOf(harness, 'point-1'))?.operations[0].state).toBe('stuck');
        expect(harness.logged).toHaveLength(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('is sent again when the mapper retries, and the lane goes on', async () => {
        const harness = await startHarness();
        let stuck = true;
        harness.respond.current = (request) => (request.kind === 'media' && stuck ? {status: 'stuck'} : DONE);
        await addLane(harness, 'point-1', ['location', 'media', 'answer']);
        await harness.outbox.whenIdle();

        stuck = false;
        await harness.storage.transaction((db) => harness.outbox.retry(db, 'point-1'));
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual([
            'point-1:location',
            'point-1:media',
            'point-1:media',
            'point-1:answer',
        ]);
        expect(await laneOf(harness, 'point-1')).toBeNull();
    });
});

describe('a failure to retry later', () => {
    function failEverything(harness: Harness, times: number[]) {
        harness.respond.current = () => {
            times.push(Date.now());

            return {status: 'retry'};
        };
    }

    it('waits 5 seconds, then twice as long each time, up to one minute', async () => {
        const harness = await startHarness();
        const times: number[] = [];
        failEverything(harness, times);

        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();
        await jest.advanceTimersByTimeAsync(5000 + 10000 + 20000 + 40000 + 60000 + 60000);

        expect(times.slice(1).map((time, index) => time - times[index])).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
    });

    it('sends nothing else meanwhile, not even other lanes', async () => {
        const harness = await startHarness();
        failEverything(harness, []);

        await addLane(harness, 'point-1', ['location', 'media']);
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        await jest.advanceTimersByTimeAsync(5000 + 10000);

        expect(new Set(kindsPerformed(harness))).toEqual(new Set(['point-1:location']));
    });

    it('goes on with the same operation when the failure ends', async () => {
        const harness = await startHarness();
        let failing = true;
        harness.respond.current = () => (failing ? {status: 'retry'} : DONE);
        await addLane(harness, 'point-1', ['location', 'media']);
        await harness.outbox.whenIdle();

        failing = false;
        await jest.advanceTimersByTimeAsync(5000);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:location', 'point-1:media']);
    });

    it('starts again from 5 seconds after something was sent', async () => {
        const harness = await startHarness();
        const times: number[] = [];
        let failing = true;
        harness.respond.current = (request) => {
            if (!failing) {
                return DONE;
            }

            times.push(Date.now());

            return request.kind === 'location' ? {status: 'retry'} : DONE;
        };
        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();
        await jest.advanceTimersByTimeAsync(5000 + 10000);

        failing = false;
        await jest.advanceTimersByTimeAsync(20000);
        await harness.outbox.whenIdle();
        failing = true;
        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();
        await jest.advanceTimersByTimeAsync(5000);

        expect(times.slice(-2).map((time) => time - times[times.length - 2])).toEqual([0, 5000]);
    });

    it('is tried at once when something is added, without waiting for the time left', async () => {
        const harness = await startHarness();
        failEverything(harness, []);
        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();

        await addLane(harness, 'point-2', ['location']);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-1:location']);
    });

    it('is tried at once, and from 5 seconds again, when the connection comes back', async () => {
        const harness = await startHarness();
        const times: number[] = [];
        failEverything(harness, times);
        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();
        await jest.advanceTimersByTimeAsync(5000 + 10000 + 20000);

        harness.outbox.reconnected();
        await harness.outbox.whenIdle();
        await jest.advanceTimersByTimeAsync(5000);

        const gaps = times.slice(1).map((time, index) => time - times[index]);
        expect(gaps.slice(-2)).toEqual([0, 5000]);
    });
});

describe('the connection', () => {
    it('sends nothing while offline, and sets no timer', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        await addLane(harness, 'point-1', ['location']);
        await harness.outbox.whenIdle();

        expect(harness.performed).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('sends what waited as soon as the connection comes back', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location']);

        harness.online.value = true;
        harness.outbox.reconnected();
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location']);
    });

    it('sends what waited when the app is woken up', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location']);

        harness.online.value = true;
        harness.outbox.wake();
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location']);
    });
});

describe('what is on the phone', () => {
    it('shows the state of each operation and the values of the lane', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location', 'answer'], {close: false});

        expect(await laneOf(harness, 'point-1')).toEqual({
            values: {},
            operations: [
                expect.objectContaining({kind: 'location', state: 'waiting', reason: null, payload: {of: 'point-1', kind: 'location'}}),
                expect.objectContaining({kind: 'answer', state: 'waiting', reason: null}),
            ],
        });
    });

    it('gives the payloads of the operations of one kind, of every lane', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location', 'media']);
        await addLane(harness, 'point-2', ['media']);

        const payloads = await harness.storage.read((db) => harness.outbox.payloads(db, 'media'));

        expect(payloads).toEqual([
            {of: 'point-1', kind: 'media'},
            {of: 'point-2', kind: 'media'},
        ]);
    });

    it('has nothing for a lane that does not exist', async () => {
        const harness = await startHarness();

        expect(await laneOf(harness, 'point-1')).toBeNull();
    });

    it('loses the lane when its owner is deleted', async () => {
        const harness = await startHarness();
        harness.online.value = false;
        await addLane(harness, 'point-1', ['location']);

        await harness.storage.transaction((db) => db.run('DELETE FROM owners WHERE id = ?', ['point-1']));

        expect(await laneOf(harness, 'point-1')).toBeNull();
    });

    it('keeps the operations when the app is closed and opened again', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'outbox-'));

        try {
            const path = join(directory, 'chatmap.db');
            const first = await startHarness(openNodeSqliteDriver(path));
            first.online.value = false;
            await addLane(first, 'point-1', ['location', 'answer']);
            await first.storage.close();

            const second = await startHarness(openNodeSqliteDriver(path));
            second.outbox.wake();
            await second.outbox.whenIdle();

            expect(kindsPerformed(second)).toEqual(['point-1:location', 'point-1:answer']);
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    });
});

describe('a lane removed while one of its operations is being sent', () => {
    it('is not brought back by the outcome, and the next lane is still sent', async () => {
        const harness = await startHarness();
        const gate = deferred<Outcome>();
        harness.respond.current = (request) => (request.lane === 'point-1' ? gate.released : DONE);
        await addLane(harness, 'point-1', ['location', 'answer']);
        await addLane(harness, 'point-2', ['location']);

        await harness.storage.transaction((db) => harness.outbox.remove(db, 'point-1'));
        gate.release(DONE);
        await harness.outbox.whenIdle();

        expect(kindsPerformed(harness)).toEqual(['point-1:location', 'point-2:location']);
        expect(await laneOf(harness, 'point-1')).toBeNull();
        expect(harness.settled.map((event) => event.lane)).toEqual(['point-2']);
    });
});
