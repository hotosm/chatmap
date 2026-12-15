import {createApiClient} from '@/api';
import {createConnectivity} from '@/connectivity';
import {createHistory} from '@/history';
import {createMapping, mappingModule} from '@/mapping';
import {createMaps, mapsModule} from '@/maps';
import {createPoints, pointsModules} from '@/points';
import type {ModuleMigrations} from '@/storage';

import type {App, Platform} from './types';

export function appModules(): ModuleMigrations[] {
    return [mapsModule(), ...pointsModules(), mappingModule()];
}

export function createApp(platform: Platform): App {
    const {storage, now, newId} = platform;
    const log = platform.log ?? ((message, error) => console.warn(message, error));
    const tasks = new Set<Promise<unknown>>();

    function inBackground(task: Promise<unknown>, what: string): void {
        const tracked: Promise<unknown> = task
            .catch((error: unknown) => log(what, error))
            .finally(() => {
                tasks.delete(tracked);
            });

        tasks.add(tracked);
    }

    const connectivity = createConnectivity({check: () => api.health()});
    const api = createApiClient({...platform.api, reachability: (answered) => connectivity.reachability(answered)});
    const points = createPoints({
        storage,
        api,
        files: platform.pointsFiles,
        isOnline: () => connectivity.online(),
        log,
    });
    const maps = createMaps({
        storage,
        api,
        now,
        pendingPoints: (db, mapId) => points.pendingCount(db, mapId),
        log,
    });
    const history = createHistory({
        api,
        isOnline: () => connectivity.online(),
        onForbidden: () => inBackground(maps.refresh(), 'Refreshing the maps after losing access failed'),
        log,
    });
    const mapping = createMapping({
        storage,
        points,
        maps,
        history,
        connectivity,
        files: platform.unusedFiles,
        now,
        newId,
        log,
    });

    return {
        storage,
        connectivity,
        api,
        maps,
        points,
        history,
        mapping,
        capture: platform.capture,
        start() {
            const stopReconnection = connectivity.onReconnect(() => {
                inBackground(
                    maps.refresh().finally(() => {
                        points.reconnected();
                        history.reconnected();
                    }),
                    'Refreshing the maps after reconnecting failed',
                );
            });

            inBackground(mapping.prune(), 'Deleting the old conversations failed');
            inBackground(points.sweepMedia(), 'Sweeping the media files failed');
            inBackground(maps.refresh(), 'Refreshing the maps failed');
            points.wake();

            return stopReconnection;
        },
        wake: () => points.wake(),
        async whenIdle() {
            await Promise.all([...tasks]);
            await points.whenIdle();
            await history.whenIdle();
        },
    };
}
