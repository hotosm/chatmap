import {Stack} from 'expo-router/stack';
import * as SplashScreen from 'expo-splash-screen';
import {StatusBar} from 'expo-status-bar';
import {useEffect, useState} from 'react';
import {Alert, StyleSheet, Text, View} from 'react-native';

import {AppProvider} from '@/ui/app-context';
import {watchLostMaps} from '@/ui/lost-maps-notice';
import {openApp} from '@/ui/open-app';
import {colors} from '@/ui/theme';
import {bindToPhone} from '@/wiring/phone';
import type {App} from '@/wiring';

void SplashScreen.preventAutoHideAsync();

type Opening = {state: 'opening'} | {state: 'open'; app: App} | {state: 'failed'};

export default function RootLayout() {
    const [opening, setOpening] = useState<Opening>({state: 'opening'});
    const app = opening.state === 'open' ? opening.app : null;

    useEffect(() => {
        openApp()
            .then((opened) => setOpening({state: 'open', app: opened}))
            .catch((error: unknown) => {
                console.error('Opening the app failed', error);
                setOpening({state: 'failed'});
            });
    }, []);

    useEffect(() => {
        if (opening.state !== 'opening') {
            void SplashScreen.hideAsync();
        }
    }, [opening.state]);

    useEffect(() => {
        if (app === null) {
            return undefined;
        }

        const stopBinding = bindToPhone(app);
        const stopNotices = watchLostMaps({
            maps: app.maps,
            storage: app.storage,
            show: ({title, message}) => Alert.alert(title, message),
        });

        return () => {
            stopNotices();
            stopBinding();
        };
    }, [app]);

    if (opening.state === 'opening') {
        return null;
    }

    if (app === null) {
        return (
            <View style={styles.failed}>
                <Text style={styles.failedTitle}>The app could not start</Text>
                <Text style={styles.failedMessage}>Close it and open it again. If it keeps happening, reinstall it.</Text>
            </View>
        );
    }

    return (
        <AppProvider app={app}>
            <StatusBar style="dark" />
            <Stack />
        </AppProvider>
    );
}

const styles = StyleSheet.create({
    failed: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        backgroundColor: colors.background,
    },
    failedTitle: {
        color: colors.text,
        fontSize: 18,
        fontWeight: '600',
    },
    failedMessage: {
        marginTop: 8,
        color: colors.textMuted,
        fontSize: 14,
        textAlign: 'center',
    },
});
