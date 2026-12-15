import {
    createCapture,
    VIDEO_LIMIT_SECONDS,
    type Capture,
    type CaptureRequest,
    type PermissionPort,
    type PermissionState,
} from '@/capture';

type FakePermission = PermissionPort & {
    state: {current: PermissionState; afterAsking: PermissionState};
    asked: jest.Mock<Promise<PermissionState>, []>;
};

function permission(
    current: PermissionState = {granted: true, can_ask_again: true},
    afterAsking: PermissionState = {granted: true, can_ask_again: true},
): FakePermission {
    const state = {current, afterAsking};
    const asked = jest.fn<Promise<PermissionState>, []>(async () => {
        state.current = state.afterAsking;

        return state.afterAsking;
    });

    return {get: async () => state.current, request: asked, state, asked};
}

type Harness = {
    capture: Capture;
    camera: FakePermission;
    microphone: FakePermission;
    deleted: string[];
    openedSettings: {total: number};
    log: jest.Mock;
};

function startHarness(options: {camera?: FakePermission; microphone?: FakePermission; failToDelete?: boolean} = {}): Harness {
    const camera = options.camera ?? permission();
    const microphone = options.microphone ?? permission();
    const deleted: string[] = [];
    const openedSettings = {total: 0};
    const log = jest.fn();

    const capture = createCapture({
        camera,
        microphone,
        openSettings: async () => {
            openedSettings.total += 1;
        },
        deleteFile: async (file) => {
            if (options.failToDelete) {
                throw new Error('could not delete');
            }

            deleted.push(file);
        },
        log,
    });

    return {capture, camera, microphone, deleted, openedSettings, log};
}

async function tick() {
    for (let turn = 0; turn < 5; turn += 1) {
        await Promise.resolve();
    }
}

function currentOf(harness: Harness): CaptureRequest {
    const request = harness.capture.current();

    if (request === null) {
        throw new Error('There is no capture waiting for the screen');
    }

    return request;
}

describe('the location', () => {
    it('waits for the screen, and gives the place it finishes with', async () => {
        const harness = startHarness();
        const result = harness.capture.location();
        await tick();

        const request = currentOf(harness);
        expect(request.kind).toBe('location');
        if (request.kind !== 'location') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'captured', latitude: -34.6, longitude: -58.38});

        expect(await result).toEqual({kind: 'captured', latitude: -34.6, longitude: -58.38});
        expect(harness.capture.current()).toBeNull();
    });

    it('is cancelled when the screen says so', async () => {
        const harness = startHarness();
        const result = harness.capture.location();
        await tick();

        const request = currentOf(harness);
        if (request.kind !== 'location') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'cancelled'});

        expect(await result).toEqual({kind: 'cancelled'});
    });

    it('opens even when the location permission is missing, because the picker deals with it', async () => {
        const harness = startHarness({camera: permission({granted: false, can_ask_again: false})});

        void harness.capture.location();
        await tick();

        expect(harness.capture.current()?.kind).toBe('location');
    });
});

describe('a photo or a video', () => {
    it('waits for the screen, and gives the file it finishes with and what it is', async () => {
        const harness = startHarness();
        const result = harness.capture.photoOrVideo();
        await tick();

        const request = currentOf(harness);
        expect(request.kind).toBe('photo_or_video');
        if (request.kind !== 'photo_or_video') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'captured', media: 'video', file: 'file:///video.mp4'});

        expect(await result).toEqual({kind: 'captured', media: 'video', file: 'file:///video.mp4'});
    });

    it('is cancelled when the screen says so', async () => {
        const harness = startHarness();
        const result = harness.capture.photoOrVideo();
        await tick();

        currentOf(harness).cancel();

        expect(await result).toEqual({kind: 'cancelled'});
    });

    it('asks for the camera permission when it is not granted yet, and goes on when it is given', async () => {
        const camera = permission({granted: false, can_ask_again: true}, {granted: true, can_ask_again: true});
        const harness = startHarness({camera});

        void harness.capture.photoOrVideo();
        await tick();

        expect(camera.asked).toHaveBeenCalledTimes(1);
        expect(harness.capture.current()?.kind).toBe('photo_or_video');
    });

    it('does not ask for what is already granted', async () => {
        const harness = startHarness();

        void harness.capture.photoOrVideo();
        await tick();

        expect(harness.camera.asked).not.toHaveBeenCalled();
    });

    it('says there is no permission, and that it can be asked again, when the mapper denies it', async () => {
        const camera = permission({granted: false, can_ask_again: true}, {granted: false, can_ask_again: true});
        const harness = startHarness({camera});

        expect(await harness.capture.photoOrVideo()).toEqual({kind: 'no_permission', can_ask_again: true});
        expect(harness.capture.current()).toBeNull();
    });

    it('says there is no permission, and that it cannot be asked again, without asking, when the phone no longer lets', async () => {
        const camera = permission({granted: false, can_ask_again: false});
        const harness = startHarness({camera});

        expect(await harness.capture.photoOrVideo()).toEqual({kind: 'no_permission', can_ask_again: false});
        expect(camera.asked).not.toHaveBeenCalled();
    });

    it('says it cannot be asked again when the mapper denies it for good while it is being asked', async () => {
        const camera = permission({granted: false, can_ask_again: true}, {granted: false, can_ask_again: false});
        const harness = startHarness({camera});

        expect(await harness.capture.photoOrVideo()).toEqual({kind: 'no_permission', can_ask_again: false});
    });

    it('does not use the permission of the microphone', async () => {
        const harness = startHarness({microphone: permission({granted: false, can_ask_again: false})});

        void harness.capture.photoOrVideo();
        await tick();

        expect(harness.capture.current()?.kind).toBe('photo_or_video');
    });
});

describe('an audio', () => {
    it('waits for the screen, and gives the file it finishes with', async () => {
        const harness = startHarness();
        const result = harness.capture.audio();
        await tick();

        const request = currentOf(harness);
        expect(request.kind).toBe('audio');
        if (request.kind !== 'audio') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'captured', media: 'audio', file: 'file:///audio.m4a'});

        expect(await result).toEqual({kind: 'captured', media: 'audio', file: 'file:///audio.m4a'});
    });

    it('needs the permission of the microphone, and not the one of the camera', async () => {
        const microphone = permission({granted: false, can_ask_again: false});
        const harness = startHarness({microphone, camera: permission({granted: false, can_ask_again: false})});

        expect(await harness.capture.audio()).toEqual({kind: 'no_permission', can_ask_again: false});
        expect(harness.camera.asked).not.toHaveBeenCalled();
    });

    it('asks for the microphone permission when it is not granted yet', async () => {
        const microphone = permission({granted: false, can_ask_again: true}, {granted: true, can_ask_again: true});
        const harness = startHarness({microphone});

        void harness.capture.audio();
        await tick();

        expect(microphone.asked).toHaveBeenCalledTimes(1);
        expect(harness.capture.current()?.kind).toBe('audio');
    });
});

describe('the microphone for a video', () => {
    it('is granted when it is', async () => {
        const harness = startHarness();

        expect(await harness.capture.microphoneForVideo()).toEqual({granted: true});
    });

    it('is asked for when it is not granted yet', async () => {
        const microphone = permission({granted: false, can_ask_again: true}, {granted: true, can_ask_again: true});
        const harness = startHarness({microphone});

        expect(await harness.capture.microphoneForVideo()).toEqual({granted: true});
        expect(microphone.asked).toHaveBeenCalledTimes(1);
    });

    it('says whether it can be asked again when it is not given', async () => {
        const blocked = startHarness({microphone: permission({granted: false, can_ask_again: false})});
        const denied = startHarness({
            microphone: permission({granted: false, can_ask_again: true}, {granted: false, can_ask_again: true}),
        });

        expect(await blocked.capture.microphoneForVideo()).toEqual({granted: false, can_ask_again: false});
        expect(await denied.capture.microphoneForVideo()).toEqual({granted: false, can_ask_again: true});
    });

    it('does not open anything for the screen, nor stop one that is open', async () => {
        const harness = startHarness();
        void harness.capture.photoOrVideo();
        await tick();

        await harness.capture.microphoneForVideo();

        expect(harness.capture.current()?.kind).toBe('photo_or_video');
    });
});

describe('the camera permission, for what the screens do with the camera themselves', () => {
    it('is granted when it is, without asking', async () => {
        const harness = startHarness();

        expect(await harness.capture.cameraPermission()).toEqual({granted: true});
        expect(harness.camera.asked).not.toHaveBeenCalled();
    });

    it('is asked for when it is not granted yet', async () => {
        const camera = permission({granted: false, can_ask_again: true}, {granted: true, can_ask_again: true});
        const harness = startHarness({camera});

        expect(await harness.capture.cameraPermission()).toEqual({granted: true});
        expect(camera.asked).toHaveBeenCalledTimes(1);
    });

    it('says whether it can be asked again when it is not given', async () => {
        const blocked = startHarness({camera: permission({granted: false, can_ask_again: false})});
        const denied = startHarness({
            camera: permission({granted: false, can_ask_again: true}, {granted: false, can_ask_again: true}),
        });

        expect(await blocked.capture.cameraPermission()).toEqual({granted: false, can_ask_again: false});
        expect(blocked.camera.asked).not.toHaveBeenCalled();
        expect(await denied.capture.cameraPermission()).toEqual({granted: false, can_ask_again: true});
    });

    it('does not use the microphone, nor open anything for the screen', async () => {
        const harness = startHarness({microphone: permission({granted: false, can_ask_again: false})});

        await harness.capture.cameraPermission();

        expect(harness.microphone.asked).not.toHaveBeenCalled();
        expect(harness.capture.current()).toBeNull();
    });
});

describe('one capture at a time', () => {
    it('cancels at once what is asked while another is open, and keeps the first', async () => {
        const harness = startHarness();
        const first = harness.capture.photoOrVideo();
        await tick();

        expect(await harness.capture.audio()).toEqual({kind: 'cancelled'});
        expect(await harness.capture.location()).toEqual({kind: 'cancelled'});
        expect(harness.capture.current()?.kind).toBe('photo_or_video');

        currentOf(harness).cancel();
        expect(await first).toEqual({kind: 'cancelled'});
    });

    it('cancels what is asked while a permission is being asked for', async () => {
        const camera = permission({granted: false, can_ask_again: true});
        let answer: (state: PermissionState) => void = () => undefined;
        camera.asked.mockImplementation(
            () =>
                new Promise<PermissionState>((resolve) => {
                    answer = resolve;
                }),
        );
        const harness = startHarness({camera});

        const first = harness.capture.photoOrVideo();
        await tick();
        expect(await harness.capture.photoOrVideo()).toEqual({kind: 'cancelled'});

        answer({granted: true, can_ask_again: true});
        await tick();
        currentOf(harness).cancel();
        expect(await first).toEqual({kind: 'cancelled'});
    });

    it('lets another capture start once the first one ended', async () => {
        const harness = startHarness();
        const first = harness.capture.location();
        await tick();
        const request = currentOf(harness);
        if (request.kind !== 'location') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'cancelled'});
        await first;

        void harness.capture.audio();
        await tick();

        expect(harness.capture.current()?.kind).toBe('audio');
    });

    it('lets another capture start after a permission was denied', async () => {
        const camera = permission({granted: false, can_ask_again: false});
        const harness = startHarness({camera});
        await harness.capture.photoOrVideo();

        void harness.capture.location();
        await tick();

        expect(harness.capture.current()?.kind).toBe('location');
    });

    it('takes the first thing the screen finishes with, and ignores what comes after', async () => {
        const harness = startHarness();
        const result = harness.capture.photoOrVideo();
        await tick();
        const request = currentOf(harness);
        if (request.kind !== 'photo_or_video') {
            throw new Error('unreachable');
        }

        request.finish({kind: 'captured', media: 'photo', file: 'file:///first.jpg'});
        request.finish({kind: 'captured', media: 'photo', file: 'file:///second.jpg'});

        expect(await result).toEqual({kind: 'captured', media: 'photo', file: 'file:///first.jpg'});
    });
});

describe('a capture that already ended', () => {
    it('does not disturb the next one when the screen finishes it again', async () => {
        const harness = startHarness();
        const first = harness.capture.photoOrVideo();
        await tick();
        const old = currentOf(harness);
        old.cancel();
        await first;

        void harness.capture.audio();
        await tick();
        old.cancel();
        old.cancel();

        expect(harness.capture.current()?.kind).toBe('audio');
    });
});

describe('telling the screen', () => {
    it('tells the listeners when a capture opens and when it ends, and not after they stop listening', async () => {
        const harness = startHarness();
        const listener = jest.fn();
        const stop = harness.capture.subscribe(listener);

        const result = harness.capture.location();
        await tick();
        expect(listener).toHaveBeenCalledTimes(1);

        const request = currentOf(harness);
        if (request.kind !== 'location') {
            throw new Error('unreachable');
        }
        request.finish({kind: 'cancelled'});
        await result;
        expect(listener).toHaveBeenCalledTimes(2);

        stop();
        void harness.capture.location();
        await tick();
        expect(listener).toHaveBeenCalledTimes(2);
    });
});

describe('the files and the settings', () => {
    it('deletes the file that was captured when it was used', async () => {
        const harness = startHarness();

        await harness.capture.release('file:///photo.jpg');

        expect(harness.deleted).toEqual(['file:///photo.jpg']);
    });

    it('does not fail when the file cannot be deleted, but says it', async () => {
        const harness = startHarness({failToDelete: true});

        await expect(harness.capture.release('file:///photo.jpg')).resolves.toBeUndefined();
        expect(harness.log).toHaveBeenCalled();
    });

    it('takes the mapper to the settings of the phone', async () => {
        const harness = startHarness();

        await harness.capture.openSettings();

        expect(harness.openedSettings.total).toBe(1);
    });
});

describe('the limit of a video', () => {
    it('is 30 seconds', () => {
        expect(VIDEO_LIMIT_SECONDS).toBe(30);
    });
});
