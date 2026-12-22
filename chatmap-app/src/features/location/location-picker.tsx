import {useQuery} from '@tanstack/react-query';
import * as Location from 'expo-location';
import {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, AppState, Linking, Modal, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';

import {colors} from '@/components/theme';
import {Button, IconButton} from '@/components/ui';

import {MAP_USER_AGENT, mapPage, parseCenterMessage, type Coordinates} from './map-page';

type LocationPickerProps = {
    visible: boolean;
    online: boolean;
    onClose: () => void;
    onPick: (coordinates: Coordinates) => void;
};

const MAP_PAGE_ORIGIN = 'about:blank';

function coordinatesOf(location: Location.LocationObject): Coordinates {
    return {latitude: location.coords.latitude, longitude: location.coords.longitude};
}

function useCurrentPosition(enabled: boolean) {
    const lastKnown = useQuery({
        queryKey: ['position', 'last-known'],
        queryFn: async () => {
            const location = await Location.getLastKnownPositionAsync();
            return location ? coordinatesOf(location) : null;
        },
        enabled,
        networkMode: 'always',
        retry: false,
        staleTime: Infinity,
        gcTime: 0,
    });
    const current = useQuery({
        queryKey: ['position', 'current'],
        queryFn: async () => coordinatesOf(await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced})),
        enabled,
        networkMode: 'always',
        retry: false,
        staleTime: Infinity,
        gcTime: 0,
    });

    const position = current.data ?? lastKnown.data ?? null;

    return {
        position,
        mapStart: lastKnown.data ?? current.data ?? null,
        failed: current.isError && position === null,
        tryAgain: () => void current.refetch(),
    };
}

function PermissionMessage({permission, onAsk}: {permission: Location.LocationPermissionResponse; onAsk: () => void}) {
    return permission.canAskAgain ? (
        <View style={styles.message}>
            <Text style={styles.messageText}>ChatMap needs your location to place the point.</Text>
            <Button label="Allow location" onPress={onAsk} testID="allow-location" />
        </View>
    ) : (
        <View style={styles.message}>
            <Text style={styles.messageText}>
                Location access is turned off for ChatMap. Open your phone settings, allow Location, and come back.
            </Text>
            <Button label="Open settings" onPress={() => void Linking.openSettings()} testID="open-location-settings" />
        </View>
    );
}

function PickerContent({online, onPick}: {online: boolean; onPick: (coordinates: Coordinates) => void}) {
    const [permission, requestPermission, getPermission] = Location.useForegroundPermissions();
    const granted = permission?.granted ?? false;
    const {position, mapStart, failed, tryAgain} = useCurrentPosition(granted);
    const [mapCenter, setMapCenter] = useState<Coordinates | null>(null);
    const picked = useRef(false);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') void getPermission();
        });
        return () => subscription.remove();
    }, [getPermission]);

    const pick = (coordinates: Coordinates | null) => {
        if (coordinates === null || picked.current) return;
        picked.current = true;
        onPick(coordinates);
    };

    const onMapMessage = (event: WebViewMessageEvent) => {
        const center = parseCenterMessage(event.nativeEvent.data);
        if (center) setMapCenter(center);
    };

    if (!permission) {
        return <ActivityIndicator style={styles.message} color={colors.primary} />;
    }

    if (!granted) {
        return <PermissionMessage permission={permission} onAsk={() => void requestPermission()} />;
    }

    return (
        <View style={styles.content}>
            {online && mapStart ? (
                <WebView
                    style={styles.map}
                    source={{html: mapPage(mapStart)}}
                    originWhitelist={[MAP_PAGE_ORIGIN]}
                    onShouldStartLoadWithRequest={(request) => request.url === MAP_PAGE_ORIGIN}
                    setSupportMultipleWindows={false}
                    userAgent={MAP_USER_AGENT}
                    onMessage={onMapMessage}
                />
            ) : (
                <View style={styles.message}>
                    {position === null && !failed && <ActivityIndicator color={colors.primary} />}
                    <Text style={styles.messageText}>
                        {failed
                            ? 'Could not find your location. Try again.'
                            : position === null
                              ? 'Finding your location…'
                              : 'The map needs a connection. You can send your current location.'}
                    </Text>
                    {failed && <Button label="Try again" variant="secondary" onPress={tryAgain} />}
                </View>
            )}
            <View style={styles.actions}>
                {online && mapStart && (
                    <Button label="Send this place" onPress={() => pick(mapCenter)} disabled={mapCenter === null} testID="send-map-center" />
                )}
                <Button
                    label="Send current location"
                    variant={online && mapStart ? 'secondary' : 'primary'}
                    onPress={() => pick(position)}
                    disabled={position === null}
                    testID="send-current-location"
                />
            </View>
        </View>
    );
}

export function LocationPicker({visible, online, onClose, onPick}: LocationPickerProps) {
    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            <SafeAreaView style={styles.screen} testID="location-picker">
                <View style={styles.header}>
                    <Text style={styles.title}>Share a location</Text>
                    <IconButton
                        source={require('@/assets/icons/x-lg.svg')}
                        accessibilityLabel="Close"
                        onPress={onClose}
                        testID="close-location-picker"
                    />
                </View>
                {visible && <PickerContent online={online} onPick={onPick} />}
            </SafeAreaView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: colors.background,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    title: {
        color: colors.text,
        fontSize: 17,
        fontWeight: '600',
    },
    content: {
        flex: 1,
    },
    map: {
        flex: 1,
    },
    message: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
    },
    messageText: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
    actions: {
        gap: 10,
        padding: 16,
    },
});
