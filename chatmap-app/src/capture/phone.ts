import {Camera} from 'expo-camera';
import {getRecordingPermissionsAsync, requestRecordingPermissionsAsync} from 'expo-audio';
import {File} from 'expo-file-system';
import {Linking} from 'react-native';

import {createCapture} from './capture';
import type {Capture, PermissionPort, PermissionState} from './types';

type Response = {granted: boolean; canAskAgain: boolean};

function stateOf(response: Response): PermissionState {
    return {granted: response.granted, can_ask_again: response.canAskAgain};
}

function portOf(get: () => Promise<Response>, request: () => Promise<Response>): PermissionPort {
    return {
        get: async () => stateOf(await get()),
        request: async () => stateOf(await request()),
    };
}

export function createPhoneCapture(): Capture {
    return createCapture({
        camera: portOf(Camera.getCameraPermissionsAsync, Camera.requestCameraPermissionsAsync),
        microphone: portOf(getRecordingPermissionsAsync, requestRecordingPermissionsAsync),
        openSettings: () => Linking.openSettings(),
        deleteFile: async (file) => {
            const target = new File(file);

            if (target.exists) {
                target.delete();
            }
        },
    });
}
