import {useSyncExternalStore} from 'react';

import type {Connectivity} from '@/connectivity';

export function useOnline(connectivity: Connectivity): boolean {
    return useSyncExternalStore(connectivity.subscribe, connectivity.online);
}
