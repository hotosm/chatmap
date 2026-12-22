import type {SQLiteDatabase} from 'expo-sqlite';

import type {AppBot, ContributorMap} from '@/lib/api';

export type MapListItem = {id: string; name: string; nickname: string};

export type MapList = {maps: MapListItem[]; updatedAt: number | null};

export type LostMap = {name: string; unsentPoints: number};

export type MapsReplacement = {lostMaps: LostMap[]; mediaFileNamesToDelete: string[]};

const UNSENT_POINTS_OF_MAP = `
    SELECT COUNT(*) AS count
    FROM points
    WHERE map_id = ?
      AND (
          location_status = 'pending'
          OR media_status = 'pending'
          OR EXISTS (
              SELECT 1 FROM survey_answers
              WHERE survey_answers.point_app_id = points.app_generated_id
                AND survey_answers.status = 'pending'
          )
      )
`;

export async function readMapList(db: SQLiteDatabase): Promise<MapList> {
    const maps = await db.getAllAsync<MapListItem>(
        'SELECT id, name, nickname FROM maps ORDER BY name COLLATE NOCASE, id',
    );
    const newest = await db.getFirstAsync<{updated_at: number | null}>('SELECT MAX(updated_at) AS updated_at FROM maps');

    return {maps, updatedAt: newest?.updated_at ?? null};
}

export async function readMapBot(db: SQLiteDatabase, mapId: string): Promise<AppBot | null> {
    const row = await db.getFirstAsync<{bot_json: string | null}>('SELECT bot_json FROM maps WHERE id = ?', [mapId]);
    return row?.bot_json ? (JSON.parse(row.bot_json) as AppBot) : null;
}

export async function turnOffMapBot(db: SQLiteDatabase, mapId: string): Promise<void> {
    await db.runAsync('UPDATE maps SET bot_json = NULL WHERE id = ?', [mapId]);
}

async function forgetMap(db: SQLiteDatabase, mapId: string): Promise<{unsentPoints: number; mediaFileNames: string[]}> {
    const unsent = await db.getFirstAsync<{count: number}>(UNSENT_POINTS_OF_MAP, [mapId]);
    const files = await db.getAllAsync<{media_file_name: string}>(
        'SELECT media_file_name FROM points WHERE map_id = ? AND media_file_name IS NOT NULL',
        [mapId],
    );

    await db.runAsync('DELETE FROM maps WHERE id = ?', [mapId]);

    return {unsentPoints: unsent?.count ?? 0, mediaFileNames: files.map((row) => row.media_file_name)};
}

export async function replaceMaps(
    db: SQLiteDatabase,
    fetched: ContributorMap[],
    refreshedAt: number,
): Promise<MapsReplacement> {
    const stored = await db.getAllAsync<{id: string; name: string}>('SELECT id, name FROM maps');
    const fetchedIds = new Set(fetched.map((map) => map.id));
    const lostMaps: LostMap[] = [];
    const mediaFileNamesToDelete: string[] = [];

    for (const map of stored) {
        if (fetchedIds.has(map.id)) continue;

        const forgotten = await forgetMap(db, map.id);
        lostMaps.push({name: map.name, unsentPoints: forgotten.unsentPoints});
        mediaFileNamesToDelete.push(...forgotten.mediaFileNames);
    }

    for (const map of fetched) {
        await db.runAsync(
            `INSERT INTO maps (id, name, nickname, bot_json, updated_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET
                name = excluded.name,
                nickname = excluded.nickname,
                bot_json = excluded.bot_json,
                updated_at = excluded.updated_at`,
            [map.id, map.name, map.nickname, map.bot === null ? null : JSON.stringify(map.bot), refreshedAt],
        );
    }

    return {lostMaps, mediaFileNamesToDelete};
}
