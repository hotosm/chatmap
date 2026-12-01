import {getDatabase} from '../storage/database';
import {surveyOf} from '../storage/maps';
import {requestSync} from '../sync';
import {emitQueueChanged} from './events';
import {deleteMedia, exclusiveMedia, persistMedia} from './media';
import {attachMedia, deleteItem, enqueuePoint, skipMedia} from './store';

export async function capturePoint(mapId: string, latitude: number, longitude: number): Promise<number> {
    const db = await getDatabase();
    // The point keeps the questions the map has now, even if a refresh brings others before it is answered
    const survey = await surveyOf(db, mapId);

    const id = await enqueuePoint(db, {
        mapId,
        capturedAt: new Date().toISOString(),
        latitude,
        longitude,
        message: null,
        survey: survey.length > 0 ? survey : null,
    });

    emitQueueChanged();
    requestSync();

    return id;
}

export async function addMedia(itemId: number, temporaryUri: string): Promise<boolean> {
    const capturedAt = new Date().toISOString();

    const attached = await exclusiveMedia(async () => {
        const uri = await persistMedia(temporaryUri);
        const done = await attachMedia(await getDatabase(), itemId, uri, capturedAt);

        if (!done) {
            deleteMedia(uri);
        }

        return done;
    });

    deleteMedia(temporaryUri);
    emitQueueChanged();
    requestSync();

    return attached;
}

export async function continueWithoutMedia(itemId: number): Promise<void> {
    await skipMedia(await getDatabase(), itemId);
    emitQueueChanged();
    requestSync();
}

export async function dismissItem(itemId: number): Promise<void> {
    const uri = await deleteItem(await getDatabase(), itemId);

    if (uri) {
        deleteMedia(uri);
    }

    emitQueueChanged();
}
