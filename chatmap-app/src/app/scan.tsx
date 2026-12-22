import {CameraView, useCameraPermissions, type BarcodeScanningResult} from 'expo-camera';
import {router} from 'expo-router';
import {useEffect, useRef, useState} from 'react';
import {AppState, Linking, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button} from '@/components/ui';
import {parseInvitation} from '@/features/maps/maps';

export {RouteErrorBoundary as ErrorBoundary} from '@/components/ui';

export default function ScanScreen() {
    const [permission, requestPermission, getPermission] = useCameraPermissions();
    const scanHandled = useRef(false);
    const [notAnInvitation, setNotAnInvitation] = useState(false);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') {
                void getPermission();
            }
        });
        return () => subscription.remove();
    }, [getPermission]);

    const onBarcodeScanned = ({data}: BarcodeScanningResult) => {
        if (scanHandled.current) return;
        scanHandled.current = true;

        const token = parseInvitation(data);
        if (token) {
            router.replace({pathname: '/join', params: {token}});
        } else {
            setNotAnInvitation(true);
        }
    };

    const scanAgain = () => {
        scanHandled.current = false;
        setNotAnInvitation(false);
    };

    if (!permission) {
        return <View style={styles.screen} />;
    }

    if (!permission.granted) {
        return (
            <SafeAreaView edges={['bottom']} style={styles.message}>
                {permission.canAskAgain ? (
                    <>
                        <Text style={styles.messageText}>ChatMap needs the camera to scan an invitation.</Text>
                        <Button label="Allow camera" onPress={() => void requestPermission()} testID="allow-camera" />
                    </>
                ) : (
                    <>
                        <Text style={styles.messageText}>
                            Camera access is turned off for ChatMap. Open your phone settings, allow Camera, and come
                            back.
                        </Text>
                        <Button label="Open settings" onPress={() => void Linking.openSettings()} testID="open-settings" />
                    </>
                )}
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView edges={['bottom']} style={styles.screen}>
            <CameraView
                style={styles.camera}
                facing="back"
                barcodeScannerSettings={{barcodeTypes: ['qr']}}
                onBarcodeScanned={notAnInvitation ? undefined : onBarcodeScanned}
            />
            {notAnInvitation && (
                <View style={styles.notice}>
                    <Text style={styles.messageText}>This QR is not a ChatMap invitation.</Text>
                    <Button label="Scan again" onPress={scanAgain} testID="scan-again" />
                </View>
            )}
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: colors.background,
    },
    camera: {
        flex: 1,
    },
    message: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        padding: 24,
        backgroundColor: colors.background,
    },
    messageText: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
    notice: {
        gap: 12,
        padding: 16,
        backgroundColor: colors.background,
    },
});
