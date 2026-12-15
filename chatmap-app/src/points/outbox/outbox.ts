import type {ReadConnection, WriteConnection} from '@/storage';

import type {
    LaneView,
    Operation,
    OperationView,
    Outbox,
    OutboxOptions,
    Outcome,
    SettledEvent,
    Values,
} from './types';

const RETRY_FIRST_MS = 5000;
const RETRY_LAST_MS = 60000;

type LaneRow = {id: number; lane: string; closed: number; settled: number; values_json: string};

type OperationRow = {
    id: number;
    kind: string;
    payload: string;
    state: 'waiting' | 'done' | 'rejected' | 'stuck';
    reason: string | null;
    ends_lane: number;
};

type NextOperation = {id: number; lane: string; kind: string; payload: string; values_json: string};

type Answered = Exclude<Outcome, {status: 'retry'}>;

function viewsOf(rows: OperationRow[]): OperationView[] {
    let ended = false;

    return rows.map((row) => {
        const blocked = ended && row.state === 'waiting';

        if (row.state === 'rejected' && row.ends_lane === 1) {
            ended = true;
        }

        return {
            id: row.id,
            kind: row.kind,
            payload: JSON.parse(row.payload),
            state: blocked ? 'blocked' : row.state,
            reason: row.reason,
        };
    });
}

function operationRowsOf(db: ReadConnection, laneId: number): Promise<OperationRow[]> {
    return db.all<OperationRow>(
        'SELECT id, kind, payload, state, reason, ends_lane FROM outbox_operations WHERE lane_id = ? ORDER BY id',
        [laneId],
    );
}

function laneRowOf(db: ReadConnection, lane: string): Promise<LaneRow | null> {
    return db.first<LaneRow>('SELECT id, lane, closed, settled, values_json FROM outbox_lanes WHERE lane = ?', [lane]);
}

function firstRunnable(db: ReadConnection): Promise<NextOperation | null> {
    return db.first<NextOperation>(`
        SELECT o.id, l.lane, o.kind, o.payload, l.values_json
        FROM outbox_operations o
        JOIN outbox_lanes l ON l.id = o.lane_id
        WHERE o.state = 'waiting'
          AND NOT EXISTS (
              SELECT 1 FROM outbox_operations earlier
              WHERE earlier.lane_id = o.lane_id
                AND earlier.id < o.id
                AND NOT (earlier.state = 'done' OR (earlier.state = 'rejected' AND earlier.ends_lane = 0))
          )
        ORDER BY o.lane_id, o.id
        LIMIT 1
    `);
}

export function createOutbox(options: OutboxOptions): Outbox {
    const {storage, perform, isOnline, onRejected, onSettled} = options;
    const log = options.log ?? ((message, error) => console.warn(message, error));
    let running: Promise<void> | null = null;
    let again = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let operationsToSend = false;

    async function settle(db: WriteConnection, lane: string): Promise<void> {
        const laneRow = await laneRowOf(db, lane);

        if (laneRow === null || laneRow.settled === 1) {
            return;
        }

        const rows = await operationRowsOf(db, laneRow.id);
        const views = viewsOf(rows);
        const closed = laneRow.closed === 1;
        const ended = rows.some((row) => row.state === 'rejected' && row.ends_lane === 1);
        const somethingToSend = views.some((view) => view.state === 'waiting' || view.state === 'stuck');

        if (somethingToSend || !(closed || ended)) {
            return;
        }

        const completed = closed && views.every((view) => view.state === 'done');
        const event: SettledEvent = {lane, completed, values: JSON.parse(laneRow.values_json) as Values};

        await onSettled?.(db, event);

        if (completed) {
            await db.run('DELETE FROM outbox_lanes WHERE id = ?', [laneRow.id]);
        } else {
            await db.run('UPDATE outbox_lanes SET settled = 1 WHERE id = ?', [laneRow.id]);
        }
    }

    async function apply(db: WriteConnection, next: NextOperation, outcome: Answered): Promise<void> {
        const marked =
            outcome.status === 'done'
                ? await db.run("UPDATE outbox_operations SET state = 'done' WHERE id = ?", [next.id])
                : outcome.status === 'rejected'
                  ? await db.run(
                        "UPDATE outbox_operations SET state = 'rejected', reason = ?, ends_lane = ? WHERE id = ?",
                        [outcome.reason, outcome.ends_lane ? 1 : 0, next.id],
                    )
                  : await db.run("UPDATE outbox_operations SET state = 'stuck' WHERE id = ?", [next.id]);

        if (marked.changes === 0) {
            return;
        }

        if (outcome.status === 'rejected') {
            await onRejected?.(db, {
                lane: next.lane,
                kind: next.kind,
                reason: outcome.reason,
                ends_lane: outcome.ends_lane === true,
            });
        }

        if (outcome.status === 'done' && outcome.values !== undefined) {
            const laneRow = await laneRowOf(db, next.lane);
            const merged = {...(JSON.parse(laneRow?.values_json ?? '{}') as Values), ...outcome.values};

            await db.run('UPDATE outbox_lanes SET values_json = ? WHERE lane = ?', [JSON.stringify(merged), next.lane]);
        }

        await settle(db, next.lane);
    }

    async function performOutcomeOf(next: NextOperation): Promise<Outcome> {
        try {
            return await perform({
                lane: next.lane,
                operation_id: next.id,
                kind: next.kind,
                payload: JSON.parse(next.payload),
                values: JSON.parse(next.values_json) as Values,
            });
        } catch (error) {
            log('Sending an operation failed with an error nobody expected', error);

            return {status: 'stuck'};
        }
    }

    async function sendNext(): Promise<'sent' | 'nothing' | 'retry'> {
        const next = await storage.read((db) => firstRunnable(db));

        if (next === null) {
            return 'nothing';
        }

        const outcome = await performOutcomeOf(next);

        if (outcome.status === 'retry') {
            return 'retry';
        }

        await storage.transaction((db) => apply(db, next, outcome));

        return 'sent';
    }

    function clearTimer(): void {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    function scheduleRetry(): void {
        failures += 1;
        const delay = Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_LAST_MS);

        timer = setTimeout(() => {
            timer = null;
            wake();
        }, delay);
    }

    async function pass(): Promise<void> {
        clearTimer();

        if (!isOnline()) {
            return;
        }

        try {
            let result = await sendNext();

            while (result === 'sent') {
                result = await sendNext();
            }

            if (result === 'retry') {
                scheduleRetry();
            } else {
                failures = 0;
            }
        } catch (error) {
            log('Sending the operations failed', error);
            scheduleRetry();
        }
    }

    async function run(): Promise<void> {
        do {
            again = false;
            await pass();
        } while (again);
    }

    function wake(): void {
        if (running !== null) {
            again = true;

            return;
        }

        running = run().finally(() => {
            running = null;
        });
    }

    storage.onCommit(() => {
        if (operationsToSend) {
            operationsToSend = false;
            wake();
        }
    });

    return {
        async add(db: WriteConnection, lane: string, operation: Operation) {
            await db.run('INSERT INTO outbox_lanes (lane) VALUES (?) ON CONFLICT (lane) DO NOTHING', [lane]);
            await db.run(
                'INSERT INTO outbox_operations (lane_id, kind, payload) SELECT id, ?, ? FROM outbox_lanes WHERE lane = ?',
                [operation.kind, JSON.stringify(operation.payload), lane],
            );
            operationsToSend = true;
        },
        async close(db: WriteConnection, lane: string) {
            await db.run('UPDATE outbox_lanes SET closed = 1 WHERE lane = ?', [lane]);
            await settle(db, lane);
        },
        async retry(db: WriteConnection, lane: string) {
            await db.run(
                "UPDATE outbox_operations SET state = 'waiting' WHERE state = 'stuck' AND lane_id = (SELECT id FROM outbox_lanes WHERE lane = ?)",
                [lane],
            );
            operationsToSend = true;
        },
        async remove(db: WriteConnection, lane: string) {
            await db.run('DELETE FROM outbox_lanes WHERE lane = ?', [lane]);
        },
        async lane(db: ReadConnection, lane: string): Promise<LaneView | null> {
            const laneRow = await laneRowOf(db, lane);

            if (laneRow === null) {
                return null;
            }

            return {
                operations: viewsOf(await operationRowsOf(db, laneRow.id)),
                values: JSON.parse(laneRow.values_json) as Values,
            };
        },
        async payloads(db: ReadConnection, kind: string) {
            const rows = await db.all<{payload: string}>(
                'SELECT payload FROM outbox_operations WHERE kind = ? ORDER BY id',
                [kind],
            );

            return rows.map((row) => JSON.parse(row.payload));
        },
        wake,
        reconnected() {
            failures = 0;
            wake();
        },
        async whenIdle() {
            while (running !== null) {
                await running;
            }
        },
    };
}
