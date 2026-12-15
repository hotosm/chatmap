import type {
    Cancelled,
    Capture,
    CaptureOptions,
    CaptureRequest,
    LocationResult,
    MediaCaptured,
    MediaResult,
    Permission,
    PermissionPort,
} from './types';

const CANCELLED: Cancelled = {kind: 'cancelled'};

async function permissionOf(port: PermissionPort): Promise<Permission> {
    const current = await port.get();

    if (current.granted) {
        return {granted: true};
    }

    if (!current.can_ask_again) {
        return {granted: false, can_ask_again: false};
    }

    const asked = await port.request();

    return asked.granted ? {granted: true} : {granted: false, can_ask_again: asked.can_ask_again};
}

export function createCapture(options: CaptureOptions): Capture {
    const {camera, microphone} = options;
    const log = options.log ?? ((message, error) => console.warn(message, error));
    const listeners = new Set<() => void>();
    let busy = false;
    let request: CaptureRequest | null = null;

    function notify(): void {
        for (const listener of [...listeners]) {
            listener();
        }
    }

    function open<Result extends Cancelled | MediaCaptured | LocationResult>(
        make: (finish: (result: Result) => void, cancel: () => void) => CaptureRequest,
    ): Promise<Result> {
        return new Promise<Result>((resolve) => {
            let finished = false;

            const finish = (result: Result): void => {
                if (finished) {
                    return;
                }

                finished = true;
                request = null;
                notify();
                resolve(result);
            };

            request = make(finish, () => finish(CANCELLED as Result));
            notify();
        });
    }

    async function alone<Result>(whenBusy: Result, work: () => Promise<Result>): Promise<Result> {
        if (busy) {
            return whenBusy;
        }

        busy = true;

        try {
            return await work();
        } finally {
            busy = false;
        }
    }

    async function mediaWith(port: PermissionPort, kind: 'photo_or_video' | 'audio'): Promise<MediaResult> {
        return alone<MediaResult>(CANCELLED, async () => {
            const permission = await permissionOf(port);

            if (!permission.granted) {
                return {kind: 'no_permission', can_ask_again: permission.can_ask_again};
            }

            return open<MediaCaptured | Cancelled>((finish, cancel) => ({kind, finish, cancel}));
        });
    }

    return {
        location: () =>
            alone<LocationResult>(CANCELLED, () =>
                open<LocationResult>((finish, cancel) => ({kind: 'location', finish, cancel})),
            ),
        photoOrVideo: () => mediaWith(camera, 'photo_or_video'),
        audio: () => mediaWith(microphone, 'audio'),
        microphoneForVideo: () => permissionOf(microphone),
        cameraPermission: () => permissionOf(camera),
        openSettings: options.openSettings,
        async release(file) {
            try {
                await options.deleteFile(file);
            } catch (error) {
                log('Deleting a captured file failed', error);
            }
        },
        current: () => request,
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
    };
}
