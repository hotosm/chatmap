import {OfflineManager, type OfflinePack} from '@maplibre/maplibre-react-native';
import {useQuery} from '@tanstack/react-query';
import {useSyncExternalStore} from 'react';

import {queryClient} from '@/lib/query';

import type {Bounds} from './area';
import {MAP_STYLE_URL} from './map-style';

const LOWEST_ZOOM = 0;
const HIGHEST_TILE_ZOOM = 14;
const SAVED_AREA_KEY = ['local', 'saved-area'] as const;

export type SavedArea = {bounds: Bounds; savedAt: number};

export type AreaDownload = {percentage: number; problem: boolean} | null;

let download: AreaDownload = null;
let cancelDownload: (() => Promise<void>) | null = null;
const listeners = new Set<() => void>();

function setDownload(next: AreaDownload): void {
    download = next;
    for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function savedAtOf(pack: OfflinePack): number {
    return typeof pack.metadata?.savedAt === 'number' ? pack.metadata.savedAt : 0;
}

async function isComplete(pack: OfflinePack): Promise<boolean> {
    return (await pack.status()).state === 'complete';
}

async function deletePacks(keep: (pack: OfflinePack) => Promise<boolean>): Promise<void> {
    for (const pack of await OfflineManager.getPacks()) {
        if (!(await keep(pack))) await OfflineManager.deletePack(pack.id);
    }
}

export async function readSavedArea(): Promise<SavedArea | null> {
    const packs = await OfflineManager.getPacks();
    const newestFirst = [...packs].sort((a, b) => savedAtOf(b) - savedAtOf(a));

    for (const pack of newestFirst) {
        if (await isComplete(pack)) {
            return {bounds: pack.bounds as Bounds, savedAt: savedAtOf(pack)};
        }
    }
    return null;
}

export async function saveArea(bounds: Bounds): Promise<void> {
    if (download !== null) return;
    setDownload({percentage: 0, problem: false});

    try {
        await deletePacks(isComplete);
        const savedAt = Date.now();

        await new Promise<void>((resolve, reject) => {
            void OfflineManager.createPack(
                {
                    mapStyle: MAP_STYLE_URL,
                    bounds,
                    minZoom: LOWEST_ZOOM,
                    maxZoom: HIGHEST_TILE_ZOOM,
                    metadata: {savedAt},
                },
                (_pack, status) => {
                    if (status.state === 'complete') resolve();
                    else setDownload({percentage: status.percentage, problem: false});
                },
                () => setDownload({percentage: download?.percentage ?? 0, problem: true}),
            )
                .then((pack) => {
                    cancelDownload = async () => {
                        OfflineManager.removeListener(pack.id);
                        await OfflineManager.deletePack(pack.id);
                        reject(new Error('cancelled'));
                    };
                })
                .catch(reject);
        });

        await deletePacks(async (pack) => savedAtOf(pack) === savedAt);
    } finally {
        cancelDownload = null;
        setDownload(null);
        await queryClient.invalidateQueries({queryKey: SAVED_AREA_KEY});
    }
}

export async function cancelAreaDownload(): Promise<void> {
    await cancelDownload?.();
}

export function useSavedArea() {
    return useQuery({queryKey: SAVED_AREA_KEY, queryFn: readSavedArea, networkMode: 'always', staleTime: Infinity});
}

export function useAreaDownload(): AreaDownload {
    return useSyncExternalStore(subscribe, () => download);
}
