import type {Result} from '@/api';
import type {ReadConnection, WriteConnection} from '@/storage';

import {createOutbox, type LaneView, type OperationState, type Outcome, type PerformRequest, type Values} from './outbox';
import type {PartState, PointStatus, Points, PointsEvent, PointsListener, PointsOptions} from './types';

type OutcomeRules<T> = {
    values?: (data: T) => Values;
    endsLane?: boolean;
    alreadyDone?: string;
};

function partOf(state: OperationState, reason: string | null): PartState {
    switch (state) {
        case 'done':
            return {state: 'sent'};
        case 'rejected':
            return {state: 'rejected', reason: reason ?? 'unknown'};
        case 'stuck':
            return {state: 'stuck'};
        case 'waiting':
        case 'blocked':
            return {state: 'waiting'};
    }
}

function statusOf(pointId: string, lane: LaneView): PointStatus | null {
    const location = lane.operations.find((operation) => operation.kind === 'location');

    if (location === undefined) {
        return null;
    }

    const media = lane.operations.find((operation) => operation.kind === 'media');
    const serverId = lane.values.server_id;

    return {
        point_id: pointId,
        server_id: typeof serverId === 'string' ? serverId : null,
        location: partOf(location.state, location.reason),
        media:
            media === undefined
                ? null
                : {file: (media.payload as {file: string}).file, state: partOf(media.state, media.reason)},
        answers: lane.operations
            .filter((operation) => operation.kind === 'answer')
            .map((operation) => ({
                question_id: (operation.payload as {question_id: string}).question_id,
                state: partOf(operation.state, operation.reason),
            })),
    };
}

export function createPoints(options: PointsOptions): Points {
    const {storage, api, files} = options;
    const log = options.log ?? ((message, error) => console.warn(message, error));
    const listeners = new Set<PointsListener>();
    const sweeps = new Set<Promise<void>>();
    let sweepNeeded = false;

    function outcomeOf<T>(result: Result<T>, rules: OutcomeRules<T>): Outcome {
        switch (result.kind) {
            case 'data':
                return rules.values === undefined ? {status: 'done'} : {status: 'done', values: rules.values(result.data)};
            case 'rejected':
                return result.reason === rules.alreadyDone
                    ? {status: 'done'}
                    : {status: 'rejected', reason: result.reason, ends_lane: rules.endsLane === true};
            case 'failure':
                return {status: 'retry'};
            case 'unexpected':
                log('The server answered something the app does not know', result.detail);

                return {status: 'stuck'};
        }
    }

    async function perform(request: PerformRequest): Promise<Outcome> {
        const payload = request.payload as Record<string, never>;

        if (request.kind === 'location') {
            const location = request.payload as {
                map_id: string;
                latitude: number;
                longitude: number;
                time: string;
            };

            return outcomeOf(await api.createPoint({...location, message: null}), {
                values: (created) => ({server_id: created.id}),
                endsLane: true,
            });
        }

        const serverId = request.values.server_id;

        if (typeof serverId !== 'string') {
            log('An operation of a point came before the server made the point', request.kind);

            return {status: 'stuck'};
        }

        switch (request.kind) {
            case 'media':
                return outcomeOf(
                    await api.attachMedia(serverId, payload as unknown as {file: string; captured_at: string}),
                    {alreadyDone: 'media_already_attached'},
                );
            case 'answer':
                return outcomeOf(
                    await api.answer(serverId, payload as unknown as Parameters<typeof api.answer>[1]),
                    {},
                );
            case 'delete_answers':
                return outcomeOf(await api.deleteAnswers(serverId), {});
            default:
                log('An operation of a point is of a kind the app does not know', request.kind);

                return {status: 'stuck'};
        }
    }

    async function mapIdOf(db: ReadConnection, pointId: string): Promise<string | null> {
        const row = await db.first<{map_id: string}>('SELECT map_id FROM points WHERE id = ?', [pointId]);

        return row === null ? null : row.map_id;
    }

    async function tell(db: WriteConnection, event: PointsEvent): Promise<void> {
        for (const listener of [...listeners]) {
            await listener(db, event);
        }
    }

    const outbox = createOutbox({
        storage,
        isOnline: options.isOnline,
        log,
        perform,
        onRejected: async (db, rejection) => {
            const mapId = await mapIdOf(db, rejection.lane);

            if (mapId === null) {
                return;
            }

            if (rejection.ends_lane) {
                await tell(db, {kind: 'point_rejected', point_id: rejection.lane, map_id: mapId, reason: rejection.reason});
            } else if (rejection.kind === 'answer' && rejection.reason === 'survey_closed') {
                await tell(db, {kind: 'survey_closed', point_id: rejection.lane, map_id: mapId});
            }
        },
        onSettled: async (db, settlement) => {
            const mapId = await mapIdOf(db, settlement.lane);

            if (!settlement.completed || mapId === null) {
                return;
            }

            await tell(db, {
                kind: 'delivered',
                point_id: settlement.lane,
                map_id: mapId,
                server_id: String(settlement.values.server_id),
            });
            await db.run('DELETE FROM points WHERE id = ?', [settlement.lane]);
            sweepNeeded = true;
        },
    });

    function sweepMedia(): Promise<void> {
        const sweep = storage
            .read(async (db) => {
                const referenced = new Set((await outbox.payloads(db, 'media')).map((payload) => (payload as {file: string}).file));

                for (const uri of await files.stored()) {
                    if (!referenced.has(uri)) {
                        await files.delete(uri);
                    }
                }
            })
            .catch((error: unknown) => log('Sweeping the media files failed', error))
            .finally(() => {
                sweeps.delete(sweep);
            });

        sweeps.add(sweep);

        return sweep;
    }

    storage.onCommit(() => {
        if (sweepNeeded) {
            sweepNeeded = false;
            void sweepMedia();
        }
    });

    return {
        async createPoint(db, location) {
            await db.run('INSERT INTO points (id, map_id) VALUES (?, ?)', [location.point_id, location.map_id]);
            await outbox.add(db, location.point_id, {
                kind: 'location',
                payload: {
                    map_id: location.map_id,
                    latitude: location.latitude,
                    longitude: location.longitude,
                    time: location.time,
                },
            });
        },
        async attachMedia(db, media) {
            const file = await files.keep(media.file);

            await outbox.add(db, media.point_id, {kind: 'media', payload: {file, captured_at: media.captured_at}});
        },
        async recordAnswer(db, answer) {
            const {point_id: pointId, ...payload} = answer;

            await outbox.add(db, pointId, {kind: 'answer', payload});
        },
        async cancelAnswers(db, pointId) {
            const lane = await outbox.lane(db, pointId);

            if (lane?.operations.some((operation) => operation.kind === 'answer')) {
                await outbox.add(db, pointId, {kind: 'delete_answers', payload: {}});
            }
        },
        finish: (db, pointId) => outbox.close(db, pointId),
        retry: (db, pointId) => outbox.retry(db, pointId),
        async remove(db, pointId) {
            await db.run('DELETE FROM points WHERE id = ?', [pointId]);
            sweepNeeded = true;
        },
        async statuses(db, mapId) {
            const rows = await db.all<{id: string}>('SELECT id FROM points WHERE map_id = ? ORDER BY rowid', [mapId]);
            const statuses: PointStatus[] = [];

            for (const {id} of rows) {
                const lane = await outbox.lane(db, id);
                const status = lane === null ? null : statusOf(id, lane);

                if (status !== null) {
                    statuses.push(status);
                }
            }

            return statuses;
        },
        async pendingCount(db, mapId) {
            const row = await db.first<{total: number}>('SELECT COUNT(*) AS total FROM points WHERE map_id = ?', [mapId]);

            return row === null ? 0 : row.total;
        },
        onEvent(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        sweepMedia,
        wake: outbox.wake,
        reconnected: outbox.reconnected,
        async whenIdle() {
            await outbox.whenIdle();
            await Promise.all([...sweeps]);
            await outbox.whenIdle();
        },
    };
}
