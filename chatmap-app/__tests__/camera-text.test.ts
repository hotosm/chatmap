import {secondsLeft} from '@/ui/camera/seconds-left';
import {permissionNotice} from '@/ui/permission-notice';

describe('the time left of a video', () => {
    it.each([
        [0, 30],
        [1, 30],
        [1000, 29],
        [1001, 29],
        [29000, 1],
        [29999, 1],
        [30000, 0],
        [45000, 0],
        [-500, 30],
    ])('is shown as %s ms gone leaving %s seconds', (elapsedMs, left) => {
        expect(secondsLeft(elapsedMs, 30)).toBe(left);
    });

    it('counts from the limit it is given', () => {
        expect(secondsLeft(0, 90)).toBe(90);
    });
});

describe('the notice of a permission that was not given', () => {
    it('says what the camera is needed for, and lets the mapper try again, when the phone still asks', () => {
        expect(permissionNotice('camera', true)).toEqual({
            title: 'Camera access needed',
            message: 'ChatMap needs the camera to take a photo or a video. Tap the button again to allow it.',
            canOpenSettings: false,
        });
    });

    it('says how to turn the camera on, and offers the settings, when the phone no longer asks', () => {
        expect(permissionNotice('camera', false)).toEqual({
            title: 'Camera access needed',
            message:
                'The camera is blocked. To take a photo or a video, turn on the camera permission for ChatMap in the settings of your phone.',
            canOpenSettings: true,
        });
    });

    it('says the same for the microphone, and for what it is needed', () => {
        expect(permissionNotice('microphone', true)).toEqual({
            title: 'Microphone access needed',
            message: 'ChatMap needs the microphone to record. Tap the button again to allow it.',
            canOpenSettings: false,
        });
        expect(permissionNotice('microphone', false)).toEqual({
            title: 'Microphone access needed',
            message:
                'The microphone is blocked. To record, turn on the microphone permission for ChatMap in the settings of your phone.',
            canOpenSettings: true,
        });
    });
});
