import {queryOptions, useQuery} from '@tanstack/react-query';
import {useFocusEffect} from 'expo-router';
import {useCallback} from 'react';
import {Alert} from 'react-native';

import {joinInvitation, listMaps} from '@/lib/api';
import {localQueryOptions, withTransaction} from '@/lib/db';
import {deleteMediaFile} from '@/lib/files';
import {queryClient, queryKeys} from '@/lib/query';

import {readMapList, replaceMaps, type LostMap} from './maps-db';

export const UNTITLED_MAP = 'Untitled map';

const TOKEN_FORMAT = /^[A-Za-z0-9_-]+$/;
const INVITATION_LINK = /^hot-chatmap:\/\/join\?token=([A-Za-z0-9_-]+)$/;
const NO_LONGER_VALID = 'This invitation is no longer valid. Ask the map owner for a new QR.';

export class MapsRefreshError extends Error {
    constructor(readonly reason: string) {
        super(`The maps could not be refreshed: ${reason}`);
    }
}

export type JoinOutcome =
    | {kind: 'joined'; mapName: string}
    | {kind: 'already_member'; mapName: string}
    | {kind: 'invalid_invitation'}
    | {kind: 'removed'}
    | {kind: 'unreachable'}
    | {kind: 'unexpected'}
    | {kind: 'maps_not_loaded'};

export type JoinMessage = {text: string; final: boolean};

export type Notice = {title: string; message: string};

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function nameOf(mapName: string): string {
    return mapName.trim() === '' ? UNTITLED_MAP : mapName;
}

export function formatMoment(moment: number, now: number = Date.now()): string {
    const date = new Date(moment);
    const today = new Date(now);
    const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const sameYear = date.getFullYear() === today.getFullYear();
    const sameDay = sameYear && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();

    if (sameDay) return clock;

    const day = `${date.getDate()} ${MONTH_NAMES[date.getMonth()]}`;
    return sameYear ? `${day} ${clock}` : `${day} ${date.getFullYear()} ${clock}`;
}

function describeLostMap({name, unsentPoints}: LostMap): string {
    const lostAccess = `You no longer have access to "${nameOf(name)}".`;

    if (unsentPoints === 0) {
        return lostAccess;
    }

    const notSent = unsentPoints === 1 ? '1 pending point was not sent.' : `${unsentPoints} pending points were not sent.`;
    return `${lostAccess} ${notSent}`;
}

export function lostMapsNotice(lostMaps: LostMap[]): Notice {
    return {
        title: lostMaps.length === 1 ? 'Map unavailable' : 'Maps unavailable',
        message: lostMaps.map(describeLostMap).join('\n\n'),
    };
}

async function refreshMapsFromServer(): Promise<number> {
    const result = await listMaps();

    if (!result.ok) {
        throw new MapsRefreshError(result.kind === 'retry' ? 'unreachable' : result.code);
    }

    const refreshedAt = Date.now();
    const replacement = await withTransaction((db) => replaceMaps(db, result.data, refreshedAt));

    for (const fileName of replacement.mediaFileNamesToDelete) {
        deleteMediaFile(fileName);
    }

    if (replacement.lostMaps.length > 0) {
        const notice = lostMapsNotice(replacement.lostMaps);
        Alert.alert(notice.title, notice.message, [{text: 'OK'}]);
    }

    return refreshedAt;
}

export const serverMapsQuery = queryOptions({
    queryKey: queryKeys.serverMaps,
    queryFn: refreshMapsFromServer,
    staleTime: 0,
    retry: (failureCount, error) =>
        error instanceof MapsRefreshError && error.reason === 'unreachable' && failureCount < 1,
});

export function useMapList() {
    return useQuery(localQueryOptions(queryKeys.localMaps, readMapList));
}

export function useMapsRefresh() {
    const refresh = useQuery(serverMapsQuery);
    const {refetch} = refresh;

    useFocusEffect(
        useCallback(() => {
            void refetch({cancelRefetch: false});
        }, [refetch]),
    );

    return refresh;
}

export function parseInvitation(text: string): string | null {
    return INVITATION_LINK.exec(text.trim())?.[1] ?? null;
}

export async function joinMap(token: string | null, nickname: string): Promise<JoinOutcome> {
    if (!token || !TOKEN_FORMAT.test(token)) {
        return {kind: 'invalid_invitation'};
    }

    const result = await joinInvitation(token, nickname.trim());

    if (!result.ok) {
        if (result.kind === 'retry') return {kind: 'unreachable'};
        if (result.code === 'invitation_not_found') return {kind: 'invalid_invitation'};
        if (result.code === 'contributor_removed') return {kind: 'removed'};
        return {kind: 'unexpected'};
    }

    try {
        await queryClient.fetchQuery(serverMapsQuery);
    } catch {
        return {kind: 'maps_not_loaded'};
    }

    return {kind: result.data.alreadyJoined ? 'already_member' : 'joined', mapName: result.data.mapName};
}

export function joinMessage(outcome: Exclude<JoinOutcome, {kind: 'maps_not_loaded'}>): JoinMessage {
    switch (outcome.kind) {
        case 'joined':
            return {final: true, text: `You joined ${nameOf(outcome.mapName)}.`};
        case 'already_member':
            return {final: true, text: `You are already a contributor of ${nameOf(outcome.mapName)}.`};
        case 'invalid_invitation':
            return {final: true, text: NO_LONGER_VALID};
        case 'removed':
            return {final: true, text: 'You were removed from this map.'};
        case 'unreachable':
            return {final: false, text: 'Could not join. Check your connection and try again.'};
        case 'unexpected':
            return {final: false, text: 'Something went wrong while joining. Try again.'};
    }
}
