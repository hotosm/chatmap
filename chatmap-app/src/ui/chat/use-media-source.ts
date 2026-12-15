import {useEffect, useState} from 'react';

import type {MediaSource} from '@/timeline';
import {useApp} from '@/ui/app-context';

export type PlayableSource = {uri: string; headers?: Record<string, string>};

export type ResolvedSource =
    | {state: 'ready'; source: PlayableSource}
    | {state: 'loading'}
    | {state: 'unavailable'; because: 'offline' | 'not_loaded'};

export function useMediaSource(source: MediaSource): ResolvedSource {
    const {api} = useApp();
    const mediaId = source.from === 'server' ? source.media_id : null;
    const [fromServer, setFromServer] = useState<{mediaId: string; source: PlayableSource} | null>(null);

    useEffect(() => {
        if (mediaId === null) {
            return undefined;
        }

        let active = true;

        api.mediaSource(mediaId)
            .then((resolved) => {
                if (active) {
                    setFromServer({mediaId, source: resolved});
                }
            })
            .catch((error: unknown) => console.warn('Getting the address of a media failed', error));

        return () => {
            active = false;
        };
    }, [api, mediaId]);

    if (source.from === 'file') {
        return {state: 'ready', source: {uri: source.file}};
    }

    if (source.from === 'unavailable') {
        return {state: 'unavailable', because: source.because};
    }

    return fromServer !== null && fromServer.mediaId === source.media_id
        ? {state: 'ready', source: fromServer.source}
        : {state: 'loading'};
}
