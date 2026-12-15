import * as Network from 'expo-network';
import {useSyncExternalStore} from 'react';
import {AppState} from 'react-native';

import type {Connectivity} from './types';

export function startConnectivity(connectivity: Connectivity): () => void {
    const appState = AppState.addEventListener('change', (next) => {
        if (next === 'active') {
            connectivity.start();
        } else {
            connectivity.stop();
        }
    });
    const network = Network.addNetworkStateListener(() => connectivity.networkChanged());

    if (AppState.currentState === 'active') {
        connectivity.start();
    }

    return () => {
        appState.remove();
        network.remove();
        connectivity.stop();
    };
}

export function useOnline(connectivity: Connectivity): boolean {
    return useSyncExternalStore(connectivity.subscribe, connectivity.online);
}
