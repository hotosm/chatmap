import * as Crypto from 'expo-crypto';
import {AppState} from 'react-native';

import {phoneApiDependencies} from '@/api/phone';
import {createPhoneCapture} from '@/capture/phone';
import {startConnectivity} from '@/connectivity/phone';
import {createMediaFolder} from '@/points';
import {openPhoneStorage} from '@/storage/phone';

import {appModules, createApp} from './app';
import type {App} from './types';

export async function createPhoneApp(): Promise<App> {
    return createApp({
        storage: await openPhoneStorage(appModules()),
        api: phoneApiDependencies(),
        pointsFiles: createMediaFolder('points-media'),
        unusedFiles: createMediaFolder('unused-media'),
        capture: createPhoneCapture(),
        now: () => Date.now(),
        newId: () => Crypto.randomUUID(),
    });
}

export function bindToPhone(app: App): () => void {
    const stopConnectivity = startConnectivity(app.connectivity);
    const appState = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
            app.wake();
        }
    });
    const stopApp = app.start();

    return () => {
        stopApp();
        appState.remove();
        stopConnectivity();
    };
}
