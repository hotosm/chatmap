export type PermissionNotice = {title: string; message: string; canOpenSettings: boolean};

const DEVICES = {
    camera: {
        title: 'Camera access needed',
        askAgain: 'ChatMap needs the camera to take a photo or a video. Tap the button again to allow it.',
        blocked:
            'The camera is blocked. To take a photo or a video, turn on the camera permission for ChatMap in the settings of your phone.',
    },
    microphone: {
        title: 'Microphone access needed',
        askAgain: 'ChatMap needs the microphone to record. Tap the button again to allow it.',
        blocked:
            'The microphone is blocked. To record, turn on the microphone permission for ChatMap in the settings of your phone.',
    },
};

export function permissionNotice(device: keyof typeof DEVICES, canAskAgain: boolean): PermissionNotice {
    const texts = DEVICES[device];

    return {
        title: texts.title,
        message: canAskAgain ? texts.askAgain : texts.blocked,
        canOpenSettings: !canAskAgain,
    };
}
