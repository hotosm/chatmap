import {Alert} from 'react-native';

import {permissionNotice} from './permission-notice';

export function showPermissionNotice(
    device: 'camera' | 'microphone',
    canAskAgain: boolean,
    openSettings: () => Promise<void>,
): void {
    const notice = permissionNotice(device, canAskAgain);

    Alert.alert(
        notice.title,
        notice.message,
        notice.canOpenSettings
            ? [{text: 'Cancel', style: 'cancel'}, {text: 'Open settings', onPress: () => void openSettings()}]
            : [{text: 'OK'}],
    );
}
