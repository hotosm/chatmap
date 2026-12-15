import type {ContributedMap} from '@/api';
import type {Bot} from '@/conversation';
import type {ReadConnection, WriteConnection} from '@/storage';

import type {JoinOutcome, MapItem, Maps, MapsEvent, MapsListener, MapsOptions, RefreshOutcome} from './types';

type MapRow = {
    map_id: string;
    map_name: string | null;
    nickname: string;
    configured: number;
    bot_json: string | null;
};

export function createMaps(options: MapsOptions): Maps {
    const {storage, api, now, pendingPoints} = options;
    const log = options.log ?? ((message, error) => console.warn(message, error));
    const listeners = new Set<MapsListener>();
    let refreshing: Promise<RefreshOutcome> | null = null;

    async function tell(db: WriteConnection, event: MapsEvent): Promise<void> {
        for (const listener of [...listeners]) {
            await listener(db, event);
        }
    }

    async function replace(db: WriteConnection, fetched: ContributedMap[]): Promise<void> {
        const stored = await db.all<MapRow>(
            'SELECT map_id, map_name, nickname, configured, bot_json FROM maps ORDER BY position',
        );
        const kept = new Set(fetched.map((map) => map.map_id));
        const botBefore = new Map(stored.map((row) => [row.map_id, row.bot_json !== null]));

        for (const row of stored) {
            if (!kept.has(row.map_id)) {
                const discarded = await pendingPoints(db, row.map_id);

                await db.run('DELETE FROM maps WHERE map_id = ?', [row.map_id]);
                await tell(db, {kind: 'removed', map_id: row.map_id, map_name: row.map_name, discarded});
            }
        }

        for (const [position, map] of fetched.entries()) {
            await db.run(
                `INSERT INTO maps (map_id, map_name, nickname, position, configured, bot_json) VALUES (?, ?, ?, ?, 1, ?)
                 ON CONFLICT (map_id) DO UPDATE SET
                    map_name = excluded.map_name,
                    nickname = excluded.nickname,
                    position = excluded.position,
                    configured = 1,
                    bot_json = excluded.bot_json`,
                [map.map_id, map.map_name, map.nickname, position, map.bot === null ? null : JSON.stringify(map.bot)],
            );

            if (botBefore.get(map.map_id) === true && map.bot === null) {
                await tell(db, {kind: 'bot_gone', map_id: map.map_id});
            }
        }

        await db.run(
            `INSERT INTO maps_refresh (id, refreshed_at) VALUES (1, ?)
             ON CONFLICT (id) DO UPDATE SET refreshed_at = excluded.refreshed_at`,
            [now()],
        );
    }

    async function run(): Promise<RefreshOutcome> {
        const result = await api.maps();

        if (result.kind === 'failure') {
            return 'unreachable';
        }

        if (result.kind !== 'data') {
            log('The server did not give the maps', result);

            return 'unexpected';
        }

        await storage.transaction((db) => replace(db, result.data));

        return 'refreshed';
    }

    function refresh(): Promise<RefreshOutcome> {
        refreshing ??= run().finally(() => {
            refreshing = null;
        });

        return refreshing;
    }

    async function add(db: WriteConnection, map: {map_id: string; map_name: string}, nickname: string, created: boolean) {
        await db.run(
            `INSERT INTO maps (map_id, map_name, nickname, position)
             VALUES (?, ?, ?, COALESCE((SELECT MAX(position) FROM maps), -1) + 1)
             ON CONFLICT (map_id) DO UPDATE SET
                map_name = excluded.map_name,
                nickname = CASE WHEN ? THEN excluded.nickname ELSE maps.nickname END`,
            [map.map_id, map.map_name, nickname, created ? 1 : 0],
        );
    }

    return {
        async join(token, nickname): Promise<JoinOutcome> {
            const trimmed = nickname.trim();

            if (trimmed === '') {
                return {kind: 'nickname_required'};
            }

            const result = await api.join({token, nickname: trimmed});

            if (result.kind === 'failure') {
                return {kind: 'unreachable'};
            }

            if (result.kind === 'rejected') {
                if (result.reason === 'invitation_not_found') {
                    return {kind: 'invalid_invitation'};
                }

                return result.reason === 'contributor_removed' ? {kind: 'removed'} : {kind: 'unexpected'};
            }

            if (result.kind === 'unexpected') {
                log('The server did not answer the invitation as expected', result.detail);

                return {kind: 'unexpected'};
            }

            const map = {map_id: result.data.map_id, map_name: result.data.map_name};

            await storage.transaction((db) => add(db, map, trimmed, result.data.created));
            await refresh().catch((error: unknown) => log('Refreshing the maps after joining failed', error));

            return {kind: result.data.created ? 'joined' : 'already_member', map};
        },
        refresh,
        async list(db) {
            const rows = await db.all<MapItem>('SELECT map_id, map_name, nickname FROM maps ORDER BY position');
            const refreshed = await db.first<{refreshed_at: number}>('SELECT refreshed_at FROM maps_refresh WHERE id = 1');

            return {maps: rows, refreshed_at: refreshed === null ? null : refreshed.refreshed_at};
        },
        async configuration(db: ReadConnection, mapId) {
            const row = await db.first<{configured: number; bot_json: string | null}>(
                'SELECT configured, bot_json FROM maps WHERE map_id = ?',
                [mapId],
            );

            if (row === null) {
                return null;
            }

            return row.configured === 0
                ? {ready: false}
                : {ready: true, bot: row.bot_json === null ? null : (JSON.parse(row.bot_json) as Bot)};
        },
        async forgetBot(db, mapId) {
            await db.run('UPDATE maps SET bot_json = NULL WHERE map_id = ?', [mapId]);
        },
        onEvent(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
    };
}
