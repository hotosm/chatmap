import {AppState} from 'react-native';

import {HEALTH} from '../config';
import {connectivity} from '../connectivity/connectivity';
import {uploadAnswer} from '../contributor/answers';
import {createPoint, uploadMedia} from '../contributor/points';
import {onMapsChanged, refreshMaps} from '../contributor/refreshMaps';
import {emitQueueChanged} from '../queue/events';
import {deleteMedia, exclusiveMedia, sweepMedia} from '../queue/media';
import {
    deleteCompleted,
    markCreated,
    markMediaRejected,
    markMediaUploaded,
    markPointRejected,
    nextActionable,
    referencedMediaUris,
} from '../queue/store';
import {getDatabase} from '../storage/database';
import {closeSurvey, markAnswerRejected, markAnswerUploaded, nextWaitingAnswer} from '../survey/store';
import {SyncEngine} from './engine';

const engine = new SyncEngine(
    {
        isOnline: () => connectivity.getState() === 'online',
        next: async () => nextActionable(await getDatabase()),
        markCreated: async (id, pointId) => markCreated(await getDatabase(), id, pointId),
        markPointRejected: async (id, reason) => markPointRejected(await getDatabase(), id, reason),
        markMediaUploaded: async (id) => markMediaUploaded(await getDatabase(), id),
        markMediaRejected: async (id, reason) => markMediaRejected(await getDatabase(), id, reason),
        nextAnswer: async (itemId) => nextWaitingAnswer(await getDatabase(), itemId),
        markAnswerUploaded: async (id) => markAnswerUploaded(await getDatabase(), id),
        markAnswerRejected: async (id, reason) => markAnswerRejected(await getDatabase(), id, reason),
        closeSurvey: async (mapId, answerId) => closeSurvey(await getDatabase(), mapId, answerId),
        cleanup: async () => {
            const uris = await deleteCompleted(await getDatabase());

            uris.forEach(deleteMedia);
        },
        createPoint,
        uploadMedia,
        uploadAnswer,
        onChange: emitQueueChanged,
        log: (message, error) => console.warn(message, error),
    },
    HEALTH,
);

export function requestSync(): void {
    engine.request();
}

async function sweepStoredMedia(): Promise<void> {
    await exclusiveMedia(async () => {
        sweepMedia(new Set(await referencedMediaUris(await getDatabase())));
    });
}

export function startSync(): () => void {
    const appState = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
            engine.request();
        }
    });

    const reconnect = connectivity.onReconnect(() => {
        refreshMaps()
            .catch((error) => console.warn('Refreshing the maps after reconnecting failed', error))
            .finally(() => engine.restart());
    });

    const mapsChanged = onMapsChanged(() => {
        sweepStoredMedia().catch((error) => console.warn('Sweeping the stored media failed', error));
    });

    sweepStoredMedia().catch((error) => console.warn('Sweeping the stored media failed', error));
    engine.request();

    return () => {
        appState.remove();
        reconnect();
        mapsChanged();
    };
}
