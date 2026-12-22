import {Camera, Map} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, AppState, Modal, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button, IconButton} from '@/components/ui';

import {isInside, type Coordinates} from './area';
import {CenterPin} from './center-pin';
import {LocationPermissionMessage} from './location-permission';
import {MAP_STYLE_URL} from './map-style';
import {useSavedArea} from './offline-area';
import {useCurrentPosition} from './use-current-position';

export type {Coordinates} from './area';

type LocationPickerProps = {
    visible: boolean;
    online: boolean;
    onClose: () => void;
    onPick: (coordinates: Coordinates) => void;
};

const PICKER_ZOOM = 16;

function PickerContent({online, onPick}: {online: boolean; onPick: (coordinates: Coordinates) => void}) {
    const [permission, requestPermission, getPermission] = Location.useForegroundPermissions();
    const granted = permission?.granted ?? false;
    const {position, mapStart, failed, tryAgain} = useCurrentPosition(granted);
    const savedArea = useSavedArea();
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

    if (!permission) {
        return <ActivityIndicator style={styles.message} color={colors.primary} />;
    }

    if (!granted) {
        return <LocationPermissionMessage permission={permission} onAsk={() => void requestPermission()} />;
    }

    const saved = savedArea.data ?? null;
    const showMap = mapStart !== null && (online || (saved !== null && isInside(saved.bounds, mapStart)));

    return (
        <View style={styles.content}>
            {showMap ? (
                <View style={styles.content}>
                    <Map
                        style={styles.content}
                        mapStyle={MAP_STYLE_URL}
                        onRegionDidChange={(event) => {
                            const [longitude, latitude] = event.nativeEvent.center;
                            setMapCenter({latitude, longitude});
                        }}>
                        <Camera initialViewState={{center: [mapStart.longitude, mapStart.latitude], zoom: PICKER_ZOOM}} />
                    </Map>
                    <CenterPin />
                </View>
            ) : (
                <View style={styles.message}>
                    {position === null && !failed && <ActivityIndicator color={colors.primary} />}
                    <Text style={styles.messageText}>
                        {failed
                            ? 'Could not find your location. Try again.'
                            : position === null
                              ? 'Finding your location…'
                              : 'The map needs a connection here. You can send your current location.'}
                    </Text>
                    {failed && <Button label="Try again" variant="secondary" onPress={tryAgain} />}
                </View>
            )}
            <View style={styles.actions}>
                {showMap && (
                    <Button
                        label="Send this place"
                        onPress={() => pick(mapCenter)}
                        disabled={mapCenter === null}
                        testID="send-map-center"
                    />
                )}
                <Button
                    label="Send current location"
                    variant={showMap ? 'secondary' : 'primary'}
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
