import {onlineManager} from '@tanstack/react-query';
import * as Network from 'expo-network';
import {useSyncExternalStore} from 'react';
import {AppState} from 'react-native';

import {checkHealth, setServerAnsweredListener} from './api';

const HEALTH_POLL_MS = 30_000;
const FAILURES_TO_GO_OFFLINE = 2;

let isOnline = true;
let consecutiveFailures = 0;
let pollingTimer: ReturnType<typeof setInterval> | null = null;
let inFlightCheck: Promise<void> | null = null;

const subscribers = new Set<() => void>();
const reconnectListeners = new Set<() => void>();

function setOnline(newOnlineState: boolean): void {
    if (newOnlineState === isOnline) return;

    const cameBackOnline = !isOnline && newOnlineState;
    isOnline = newOnlineState;
    onlineManager.setOnline(newOnlineState);

    for (const listener of [...subscribers]) {
        listener();
    }

    if (cameBackOnline) {
        for (const listener of [...reconnectListeners]) {
            listener();
        }
    }
}

function recordReachability(isServerReachable: boolean): void {
    if (isServerReachable) {
        consecutiveFailures = 0;
        setOnline(true);
        return;
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= FAILURES_TO_GO_OFFLINE) {
        setOnline(false);
    }
}

function markOfflineImmediately(): void {
    consecutiveFailures = FAILURES_TO_GO_OFFLINE;
    setOnline(false);
}

export function probeServerHealth(): Promise<void> {
    if (inFlightCheck) return inFlightCheck;

    inFlightCheck = checkHealth()
        .then((isServerReachable) => recordReachability(isServerReachable))
        .finally(() => {
            inFlightCheck = null;
        });

    return inFlightCheck;
}

function startPolling(): void {
    if (pollingTimer !== null) return;
    void probeServerHealth();
    pollingTimer = setInterval(() => {
        void probeServerHealth();
    }, HEALTH_POLL_MS);
}

function stopPolling(): void {
    if (pollingTimer === null) return;
    clearInterval(pollingTimer);
    pollingTimer = null;
}

export function startConnectivity(): () => void {
    let active = true;

    onlineManager.setOnline(isOnline);
    setServerAnsweredListener(() => recordReachability(true));

    void Network.getNetworkStateAsync()
        .then((networkState) => {
            if (!active) return;
            if (networkState.isConnected === false) {
                markOfflineImmediately();
            }
        })
        .catch(() => undefined);

    const appStateSubscription = AppState.addEventListener('change', (appState) => {
        if (appState === 'active') {
            startPolling();
        } else {
            stopPolling();
        }
    });

    const networkSubscription = Network.addNetworkStateListener((networkState) => {
        if (networkState.isConnected === false) {
            markOfflineImmediately();
        } else {
            void probeServerHealth();
        }
    });

    if (AppState.currentState === 'active') {
        startPolling();
    }

    return () => {
        active = false;
        stopPolling();
        appStateSubscription.remove();
        networkSubscription.remove();
        setServerAnsweredListener(null);
    };
}

export function isOnlineNow(): boolean {
    return isOnline;
}

export function useIsOnline(): boolean {
    return useSyncExternalStore(
        (listener) => {
            subscribers.add(listener);
            return () => subscribers.delete(listener);
        },
        () => isOnline,
    );
}

export function onReconnect(listener: () => void): () => void {
    reconnectListeners.add(listener);
    return () => reconnectListeners.delete(listener);
}
