import {CameraView} from 'expo-camera';
import {router} from 'expo-router';
import {Stack} from 'expo-router/stack';
import {useCallback, useEffect, useState} from 'react';
import {AppState, StyleSheet, Text, View} from 'react-native';

import type {Permission} from '@/capture';
import {parseInvitation} from '@/maps';
import {useApp} from '@/ui/app-context';
import {Button} from '@/ui/button';
import {colors} from '@/ui/theme';

function Notice({message, children}: {message: string; children: React.ReactNode}) {
    return (
        <View style={styles.container}>
            <Stack.Screen options={{title: 'Join a map'}} />
            <Text style={styles.message}>{message}</Text>
            {children}
        </View>
    );
}

export default function ScanScreen() {
    const {capture} = useApp();
    const [permission, setPermission] = useState<Permission | null>(null);
    const [scanned, setScanned] = useState(false);
    const [invalid, setInvalid] = useState(false);

    const askForTheCamera = useCallback(() => {
        capture
            .cameraPermission()
            .then(setPermission)
            .catch((error: unknown) => console.warn('Asking for the camera permission failed', error));
    }, [capture]);

    useEffect(() => {
        askForTheCamera();
    }, [askForTheCamera]);

    const blocked = permission !== null && !permission.granted && !permission.can_ask_again;

    useEffect(() => {
        if (!blocked) {
            return undefined;
        }

        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') {
                askForTheCamera();
            }
        });

        return () => subscription.remove();
    }, [blocked, askForTheCamera]);

    if (permission === null) {
        return <View style={styles.container} />;
    }

    if (!permission.granted && permission.can_ask_again) {
        return (
            <Notice message="Camera access is needed to scan an invitation.">
                <Button label="Allow camera" testID="allow-camera" onPress={askForTheCamera} />
            </Notice>
        );
    }

    if (!permission.granted) {
        return (
            <Notice message="The camera is blocked. To scan an invitation, turn on the camera permission for ChatMap in the settings of your phone.">
                <Button label="Open settings" testID="open-settings" onPress={() => void capture.openSettings()} />
            </Notice>
        );
    }

    function scan({data}: {data: string}) {
        setScanned(true);
        const token = parseInvitation(data);

        if (token === null) {
            setInvalid(true);

            return;
        }

        router.replace({pathname: '/join', params: {token}});
    }

    function scanAgain() {
        setInvalid(false);
        setScanned(false);
    }

    return (
        <View style={styles.container} testID="scanner">
            <Stack.Screen options={{title: 'Join a map'}} />
            <CameraView
                style={StyleSheet.absoluteFill}
                barcodeScannerSettings={{barcodeTypes: ['qr']}}
                onBarcodeScanned={scanned ? undefined : scan}
            />
            {invalid && (
                <View style={styles.overlay}>
                    <Text style={styles.overlayMessage}>This code is not a ChatMap invitation.</Text>
                    <Button label="Scan again" testID="scan-again" onPress={scanAgain} />
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        gap: 12,
        backgroundColor: colors.background,
    },
    overlay: {
        position: 'absolute',
        bottom: 48,
        padding: 16,
        borderRadius: 8,
        backgroundColor: colors.surface,
        alignItems: 'center',
        gap: 12,
    },
    message: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
    overlayMessage: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
});
