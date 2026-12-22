import {useInfiniteQuery} from '@tanstack/react-query';
import {Alert} from 'react-native';

import {serverMapsQuery} from '@/features/maps/maps';
import {CONVERSATION_KEPT_MS} from '@/features/sync/sync';
import {listMapPoints, type HistoryPage, type HistoryPoint} from '@/lib/api';
import {queryClient, queryKeys} from '@/lib/query';

const LOST_ACCESS_CODES = new Set(['not_authorized', 'contributor_removed']);

export class HistoryError extends Error {
    constructor(readonly reason: string) {
        super(`The history could not be loaded: ${reason}`);
    }
}

export function historyCutoff(now: number): string {
    return new Date(now - CONVERSATION_KEPT_MS).toISOString();
}

async function fetchHistoryPage(mapId: string, before: string, cursor: string | null): Promise<HistoryPage> {
    const result = await listMapPoints(mapId, {before, cursor});

    if (result.ok) return result.data;

    if (result.kind === 'failed' && LOST_ACCESS_CODES.has(result.code)) {
        Alert.alert('Map unavailable', 'You no longer have access to this map.', [{text: 'OK'}]);
        void queryClient.refetchQueries({queryKey: serverMapsQuery.queryKey});
    }

    throw new HistoryError(result.kind === 'retry' ? 'unreachable' : result.code);
}

export function useHistory(mapId: string, before: string) {
    return useInfiniteQuery({
        queryKey: [...queryKeys.history(mapId), before],
        queryFn: ({pageParam}) => fetchHistoryPage(mapId, before, pageParam),
        initialPageParam: null as string | null,
        getNextPageParam: (lastPage) => lastPage.next ?? undefined,
        enabled: false,
        retry: false,
    });
}

export function historyPointsNotOnThePhone(
    pages: readonly HistoryPage[] | undefined,
    serverPointIdsOnThePhone: readonly string[],
): HistoryPoint[] {
    const onThePhone = new Set(serverPointIdsOnThePhone);
    return (pages ?? []).flatMap((page) => page.points).filter((point) => !onThePhone.has(point.id));
}
