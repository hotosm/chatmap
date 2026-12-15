import {useEffect, useSyncExternalStore} from 'react';

import type {Capture} from '@/capture';
import type {Connectivity} from '@/connectivity';
import {CameraModal} from '@/ui/camera/camera-modal';
import {LocationPicker} from '@/ui/location/location-picker';
import {useOnline} from '@/ui/use-online';

export function CaptureHost({capture, connectivity}: {capture: Capture; connectivity: Connectivity}) {
    const request = useSyncExternalStore(capture.subscribe, capture.current);
    const online = useOnline(connectivity);

    useEffect(
        () => () => {
            capture.current()?.cancel();
        },
        [capture],
    );

    if (request === null) {
        return null;
    }

    if (request.kind === 'location') {
        return (
            <LocationPicker
                online={online}
                onClose={request.cancel}
                onPick={(latitude, longitude) => request.finish({kind: 'captured', latitude, longitude})}
            />
        );
    }

    if (request.kind === 'photo_or_video') {
        return <CameraModal request={request} capture={capture} />;
    }

    return null;
}
