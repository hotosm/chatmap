import type {HistoryPage, Result, ServerPoint} from '@/api';

import type {History, HistoryOptions, HistoryState} from './types';

const DELIVERY_DELAY_MS = 1000;
const NO_ACCESS = new Set(['not_authorized', 'contributor_removed']);
const NOTHING: HistoryState = {points: [], status: 'ready', has_more: false};

type Entry = {
    points: ServerPoint[];
    cursor: string | null;
    deeperPagesLoaded: boolean;
    status: HistoryState['status'];
    view: HistoryState;
    chain: Promise<void>;
    firstWaiting: Promise<void> | null;
    moreWaiting: Promise<void> | null;
    timer: ReturnType<typeof setTimeout> | null;
};

function withoutRepeated(points: ServerPoint[], others: ServerPoint[]): ServerPoint[] {
    const seen = new Set(others.map((point) => point.server_id));

    return points.filter((point) => !seen.has(point.server_id));
}

export function createHistory(options: HistoryOptions): History {
    const {api, isOnline, onForbidden} = options;
    const log = options.log ?? ((message, detail) => console.warn(message, detail));
    const entries = new Map<string, Entry>();
    const listeners = new Set<() => void>();

    function notify(): void {
        for (const listener of [...listeners]) {
            listener();
        }
    }

    function show(entry: Entry): void {
        entry.view = {points: entry.points, status: entry.status, has_more: entry.cursor !== null};
        notify();
    }

    function entryOf(mapId: string): Entry {
        let entry = entries.get(mapId);

        if (entry === undefined) {
            entry = {
                points: [],
                cursor: null,
                deeperPagesLoaded: false,
                status: 'ready',
                view: NOTHING,
                chain: Promise.resolve(),
                firstWaiting: null,
                moreWaiting: null,
                timer: null,
            };
            entries.set(mapId, entry);
        }

        return entry;
    }

    function queue(entry: Entry, work: () => Promise<void>): Promise<void> {
        const result = entry.chain.then(work);
        entry.chain = result.catch((error: unknown) => log('Loading the history failed', error));

        return result;
    }

    function failed(entry: Entry, mapId: string, result: Exclude<Result<HistoryPage>, {kind: 'data'}>): void {
        if (result.kind === 'rejected' && NO_ACCESS.has(result.reason)) {
            entry.points = [];
            entry.cursor = null;
            entry.deeperPagesLoaded = false;
            entry.status = 'forbidden';
            show(entry);
            onForbidden?.(mapId);

            return;
        }

        if (result.kind !== 'failure') {
            log('The server did not give the history', result);
        }

        entry.status = 'failed';
        show(entry);
    }

    async function loadFirst(mapId: string, entry: Entry): Promise<void> {
        entry.firstWaiting = null;

        if (!isOnline()) {
            return;
        }

        const result = await api.history(mapId, null);

        if (entries.get(mapId) !== entry) {
            return;
        }

        if (result.kind !== 'data') {
            failed(entry, mapId, result);

            return;
        }

        const {points, next} = result.data;

        if (entry.deeperPagesLoaded) {
            entry.points = [...points, ...withoutRepeated(entry.points, points)];
        } else {
            entry.points = points;
            entry.cursor = next;
        }

        entry.status = 'ready';
        show(entry);
    }

    async function loadMore(mapId: string, entry: Entry): Promise<void> {
        entry.moreWaiting = null;

        if (entry.cursor === null || !isOnline()) {
            return;
        }

        entry.status = 'loading_more';
        show(entry);

        const result = await api.history(mapId, entry.cursor);

        if (entries.get(mapId) !== entry) {
            return;
        }

        if (result.kind !== 'data') {
            failed(entry, mapId, result);

            return;
        }

        entry.points = [...entry.points, ...withoutRepeated(result.data.points, entry.points)];
        entry.cursor = result.data.next;
        entry.deeperPagesLoaded = true;
        entry.status = 'ready';
        show(entry);
    }

    function first(mapId: string): Promise<void> {
        const entry = entryOf(mapId);

        if (entry.firstWaiting !== null) {
            return entry.firstWaiting;
        }

        entry.firstWaiting = queue(entry, () => loadFirst(mapId, entry));

        return entry.firstWaiting;
    }

    function more(mapId: string): Promise<void> {
        const entry = entries.get(mapId);

        if (entry === undefined || entry.cursor === null) {
            return Promise.resolve();
        }

        if (entry.moreWaiting !== null) {
            return entry.moreWaiting;
        }

        entry.moreWaiting = queue(entry, () => loadMore(mapId, entry));

        return entry.moreWaiting;
    }

    return {
        first,
        more,
        close(mapId) {
            const entry = entries.get(mapId);

            if (entry === undefined) {
                return;
            }

            if (entry.timer !== null) {
                clearTimeout(entry.timer);
            }

            entries.delete(mapId);
            notify();
        },
        state: (mapId) => entries.get(mapId)?.view ?? NOTHING,
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        deliveredOn(mapId) {
            const entry = entries.get(mapId);

            if (entry === undefined) {
                return;
            }

            if (entry.timer !== null) {
                clearTimeout(entry.timer);
            }

            entry.timer = setTimeout(() => {
                entry.timer = null;
                void first(mapId);
            }, DELIVERY_DELAY_MS);
        },
        reconnected() {
            for (const mapId of [...entries.keys()]) {
                void first(mapId);
            }
        },
        async whenIdle() {
            await Promise.all([...entries.values()].map((entry) => entry.chain));
        },
    };
}
