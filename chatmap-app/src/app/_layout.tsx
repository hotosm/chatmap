import {QueryClientProvider} from '@tanstack/react-query';
import {Stack} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import {StatusBar} from 'expo-status-bar';
import {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {deleteConversationsOlderThanAMonth, startSync} from '@/features/sync/sync';
import {startConnectivity} from '@/lib/connectivity';
import {initDb} from '@/lib/db';
import {queryClient, setupQueryFocusManager} from '@/lib/query';

void SplashScreen.preventAutoHideAsync();

type BootState = 'loading' | 'ready' | 'failed';

export default function RootLayout() {
    const [boot, setBoot] = useState<BootState>('loading');

    useEffect(() => {
        let active = true;

        initDb()
            .then(() => {
                if (active) setBoot('ready');
            })
            .catch((error: unknown) => {
                console.error('Could not initialize local database', error);
                if (active) setBoot('failed');
            });

        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (boot !== 'loading') {
            void SplashScreen.hideAsync();
        }
    }, [boot]);

    useEffect(() => {
        if (boot !== 'ready') return undefined;

        const stopFocus = setupQueryFocusManager();
        const stopConnectivity = startConnectivity();
        const stopSync = startSync();

        deleteConversationsOlderThanAMonth().catch((error: unknown) =>
            console.warn('Could not delete the conversations older than a month', error),
        );

        return () => {
            stopSync();
            stopConnectivity();
            stopFocus();
        };
    }, [boot]);

    if (boot === 'loading') {
        return null;
    }

    if (boot === 'failed') {
        return (
            <View style={styles.failed}>
                <StatusBar style="dark" />
                <Text style={styles.failedTitle}>The app could not start</Text>
                <Text style={styles.failedMessage}>
                    Close it and open it again. If it keeps happening, reinstall it.
                </Text>
            </View>
        );
    }

    return (
        <QueryClientProvider client={queryClient}>
            <StatusBar style="dark" />
            <Stack>
                <Stack.Screen name="index" options={{title: 'ChatMap'}} />
                <Stack.Screen name="scan" options={{title: 'Scan invitation'}} />
                <Stack.Screen name="join" options={{title: 'Join a map'}} />
                <Stack.Screen name="error" options={{title: 'ChatMap'}} />
                <Stack.Screen name="map/[id]" options={{title: ''}} />
            </Stack>
        </QueryClientProvider>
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
