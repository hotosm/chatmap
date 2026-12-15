import type {Connectivity, ConnectivityOptions} from './types';

const CHECK_EVERY_MS = 30000;
const FAILURES_TO_BE_OFFLINE = 2;
const RETRY_FIRST_MS = 5000;
const RETRY_LAST_MS = 60000;

export function createConnectivity({check}: ConnectivityOptions): Connectivity {
    let online = true;
    let failures = 0;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let checking: Promise<void> | null = null;
    const listeners = new Set<() => void>();
    const reconnectionListeners = new Set<() => void>();

    function clearTimer(): void {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    function setOnline(next: boolean): void {
        if (next === online) {
            return;
        }

        online = next;

        for (const listener of [...listeners]) {
            listener();
        }

        if (next) {
            for (const listener of [...reconnectionListeners]) {
                listener();
            }
        }
    }

    function schedule(): void {
        clearTimer();

        if (!running) {
            return;
        }

        const delay =
            failures === 0 ? CHECK_EVERY_MS : Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_LAST_MS);

        timer = setTimeout(() => {
            timer = null;
            void checkNow();
        }, delay);
    }

    async function runCheck(): Promise<void> {
        let reachable = false;

        try {
            reachable = await check();
        } catch {
            reachable = false;
        }

        if (reachable) {
            failures = 0;
            setOnline(true);
        } else {
            failures += 1;

            if (failures >= FAILURES_TO_BE_OFFLINE) {
                setOnline(false);
            }
        }

        schedule();
    }

    function checkNow(): Promise<void> {
        clearTimer();
        checking ??= runCheck().finally(() => {
            checking = null;
        });

        return checking;
    }

    return {
        online: () => online,
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        onReconnect(listener) {
            reconnectionListeners.add(listener);

            return () => {
                reconnectionListeners.delete(listener);
            };
        },
        start() {
            running = true;
            void checkNow();
        },
        stop() {
            running = false;
            clearTimer();
        },
        networkChanged() {
            void checkNow();
        },
        reachability(answered) {
            if (!answered) {
                void checkNow();

                return;
            }

            failures = 0;
            setOnline(true);
            schedule();
        },
    };
}
