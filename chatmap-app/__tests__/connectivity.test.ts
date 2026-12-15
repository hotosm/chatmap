import {createConnectivity, type Connectivity} from '@/connectivity';

type Harness = {
    connectivity: Connectivity;
    check: jest.Mock<Promise<boolean>, []>;
    answer: {current: boolean | 'throws'};
};

function startHarness(answer: boolean | 'throws' = true): Harness {
    const state = {current: answer};
    const check = jest.fn<Promise<boolean>, []>(async () => {
        if (state.current === 'throws') {
            throw new TypeError('Network request failed');
        }

        return state.current;
    });

    return {connectivity: createConnectivity({check}), check, answer: state};
}

async function pass(milliseconds: number) {
    await jest.advanceTimersByTimeAsync(milliseconds);
}

beforeEach(() => {
    jest.useFakeTimers({doNotFake: ['nextTick', 'queueMicrotask']});
});

afterEach(() => {
    jest.useRealTimers();
});

describe('before anything is known', () => {
    it('is online, and does not ask until it is started', async () => {
        const harness = startHarness();

        await pass(120000);

        expect(harness.connectivity.online()).toBe(true);
        expect(harness.check).not.toHaveBeenCalled();
    });
});

describe('checking the server', () => {
    it('asks as soon as it is started, and every 30 seconds after that', async () => {
        const harness = startHarness();

        harness.connectivity.start();
        await pass(0);
        expect(harness.check).toHaveBeenCalledTimes(1);

        await pass(29999);
        expect(harness.check).toHaveBeenCalledTimes(1);

        await pass(1);
        expect(harness.check).toHaveBeenCalledTimes(2);

        await pass(30000);
        expect(harness.check).toHaveBeenCalledTimes(3);
    });

    it('stops asking when it is stopped, and asks at once when it is started again', async () => {
        const harness = startHarness();
        harness.connectivity.start();
        await pass(0);

        harness.connectivity.stop();
        await pass(120000);
        expect(harness.check).toHaveBeenCalledTimes(1);

        harness.connectivity.start();
        await pass(0);
        expect(harness.check).toHaveBeenCalledTimes(2);
    });

    it('does not set a timer for a check that ends after it was stopped', async () => {
        const harness = startHarness();
        harness.connectivity.start();
        harness.connectivity.stop();
        await pass(0);

        expect(jest.getTimerCount()).toBe(0);
    });

    it('asks once for checks that are asked for together', async () => {
        const harness = startHarness();

        harness.connectivity.networkChanged();
        harness.connectivity.networkChanged();
        harness.connectivity.networkChanged();
        await pass(0);

        expect(harness.check).toHaveBeenCalledTimes(1);
    });

    it('asks at once when the network changes, and then 30 seconds after that', async () => {
        const harness = startHarness();
        harness.connectivity.start();
        await pass(20000);

        harness.connectivity.networkChanged();
        await pass(0);
        expect(harness.check).toHaveBeenCalledTimes(2);

        await pass(29999);
        expect(harness.check).toHaveBeenCalledTimes(2);
        await pass(1);
        expect(harness.check).toHaveBeenCalledTimes(3);
    });
});

describe('going offline', () => {
    it('is still online after a failed check, and offline after two in a row', async () => {
        const harness = startHarness(false);

        harness.connectivity.start();
        await pass(0);
        expect(harness.connectivity.online()).toBe(true);

        await pass(5000);
        expect(harness.connectivity.online()).toBe(false);
    });

    it('does not count a failed check that was followed by a good one', async () => {
        const harness = startHarness(false);
        harness.connectivity.start();
        await pass(0);

        harness.answer.current = true;
        await pass(5000);
        harness.answer.current = false;
        await pass(30000);

        expect(harness.connectivity.online()).toBe(true);
    });

    it('takes a check that fails with an error as a failed check', async () => {
        const harness = startHarness('throws');

        harness.connectivity.start();
        await pass(5000);

        expect(harness.connectivity.online()).toBe(false);
    });

    it('asks again after 5 seconds, then twice as long each time, up to one minute', async () => {
        const harness = startHarness(false);
        const times: number[] = [];
        harness.check.mockImplementation(async () => {
            times.push(Date.now());

            return false;
        });

        harness.connectivity.start();
        await pass(5000 + 10000 + 20000 + 40000 + 60000 + 60000);

        expect(times.slice(1).map((time, index) => time - times[index])).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
    });

    it('tells the listeners that it changed, once', async () => {
        const harness = startHarness(false);
        const listener = jest.fn();
        harness.connectivity.subscribe(listener);

        harness.connectivity.start();
        await pass(60000);

        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe('coming back', () => {
    async function goOffline(harness: Harness) {
        harness.answer.current = false;
        harness.connectivity.start();
        await pass(5000);
        expect(harness.connectivity.online()).toBe(false);
    }

    it('is online with the first check that works, and tells the listeners and those who wait for a reconnection', async () => {
        const harness = startHarness();
        const changed = jest.fn();
        const reconnected = jest.fn();
        harness.connectivity.subscribe(changed);
        harness.connectivity.onReconnect(reconnected);
        await goOffline(harness);
        changed.mockClear();

        harness.answer.current = true;
        await pass(10000);

        expect(harness.connectivity.online()).toBe(true);
        expect(changed).toHaveBeenCalledTimes(1);
        expect(reconnected).toHaveBeenCalledTimes(1);
    });

    it('does not tell about a reconnection when it was never offline', async () => {
        const harness = startHarness();
        const reconnected = jest.fn();
        harness.connectivity.onReconnect(reconnected);

        harness.connectivity.start();
        await pass(120000);

        expect(reconnected).not.toHaveBeenCalled();
    });

    it('is online when a request to the server worked, without waiting for the next check', async () => {
        const harness = startHarness();
        const reconnected = jest.fn();
        harness.connectivity.onReconnect(reconnected);
        await goOffline(harness);

        harness.connectivity.reachability(true);

        expect(harness.connectivity.online()).toBe(true);
        expect(reconnected).toHaveBeenCalledTimes(1);
    });

    it('goes back to 30 seconds between checks after it came back', async () => {
        const harness = startHarness();
        await goOffline(harness);
        harness.answer.current = true;
        await pass(10000);
        harness.check.mockClear();

        await pass(29999);
        expect(harness.check).not.toHaveBeenCalled();
        await pass(1);
        expect(harness.check).toHaveBeenCalledTimes(1);
    });

    it('stops telling a listener that was removed', async () => {
        const harness = startHarness();
        const reconnected = jest.fn();
        const changed = jest.fn();
        harness.connectivity.onReconnect(reconnected)();
        harness.connectivity.subscribe(changed)();
        await goOffline(harness);

        harness.connectivity.reachability(true);

        expect(reconnected).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
    });
});

describe('what the requests to the server say', () => {
    it('postpones the next check by 30 seconds when a request worked', async () => {
        const harness = startHarness();
        harness.connectivity.start();
        await pass(20000);

        harness.connectivity.reachability(true);
        await pass(29999);
        expect(harness.check).toHaveBeenCalledTimes(1);

        await pass(1);
        expect(harness.check).toHaveBeenCalledTimes(2);
    });

    it('clears the failures that were counted when a request worked', async () => {
        const harness = startHarness(false);
        harness.connectivity.start();
        await pass(0);

        harness.connectivity.reachability(true);
        harness.answer.current = false;
        await pass(30000);

        expect(harness.connectivity.online()).toBe(true);
    });

    it('does not make it offline when a request failed: it checks first', async () => {
        const harness = startHarness();

        harness.connectivity.reachability(false);
        await pass(0);

        expect(harness.check).toHaveBeenCalledTimes(1);
        expect(harness.connectivity.online()).toBe(true);
    });

    it('sets no timer for what a request says while it is stopped', async () => {
        const harness = startHarness();

        harness.connectivity.reachability(true);

        expect(jest.getTimerCount()).toBe(0);
    });
});
