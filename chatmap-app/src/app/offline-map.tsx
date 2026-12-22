import {Camera, GeoJSONSource, Layer, Map} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, AppState, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button} from '@/components/ui';
import {AREA_RADIUS_KM, areaAround, areaOutline, type Coordinates} from '@/features/location/area';
import {LocationPermissionMessage} from '@/features/location/location-permission';
import {MAP_STYLE_URL} from '@/features/location/map-style';
import {cancelAreaDownload, saveArea, useAreaDownload, useSavedArea} from '@/features/location/offline-area';
import {useCurrentPosition} from '@/features/location/use-current-position';
import {formatMoment} from '@/features/maps/maps';
import {useIsOnline} from '@/lib/connectivity';

export {RouteErrorBoundary as ErrorBoundary} from '@/components/ui';

const AREA_ZOOM = 11;

export default function OfflineMapScreen() {
    const online = useIsOnline();
    const [permission, requestPermission, getPermission] = Location.useForegroundPermissions();
    const granted = permission?.granted ?? false;
    const {mapStart, failed, tryAgain} = useCurrentPosition(granted);
    const savedArea = useSavedArea();
    const download = useAreaDownload();
    const [center, setCenter] = useState<Coordinates | null>(null);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') void getPermission();
        });
        return () => subscription.remove();
    }, [getPermission]);

    const save = async (target: Coordinates) => {
        try {
            await saveArea(areaAround(target));
            Alert.alert('Area saved', 'This map now works without a connection.');
        } catch (error) {
            if (error instanceof Error && error.message === 'cancelled') return;
            console.warn('Could not save the area', error);
            Alert.alert('Could not save', 'The area could not be saved. Try again.');
        }
    };

    const askAndSave = (target: Coordinates) => {
        if (!savedArea.data) {
            void save(target);
            return;
        }
        Alert.alert('Replace the saved area?', 'Only one area is kept on this phone.', [
            {text: 'Cancel', style: 'cancel'},
            {text: 'Replace', onPress: () => void save(target)},
        ]);
    };

    if (!permission) {
        return <ActivityIndicator style={styles.message} color={colors.primary} />;
    }

    if (!granted) {
        return <LocationPermissionMessage permission={permission} onAsk={() => void requestPermission()} />;
    }

    if (mapStart === null) {
        return (
            <View style={styles.message}>
                {!failed && <ActivityIndicator color={colors.primary} />}
                <Text style={styles.messageText}>
                    {failed ? 'Could not find your location. Try again.' : 'Finding your location…'}
                </Text>
                {failed && <Button label="Try again" variant="secondary" onPress={tryAgain} />}
            </View>
        );
    }

    const target = center ?? mapStart;

    return (
        <SafeAreaView edges={['bottom']} style={styles.screen}>
            <Map
                testID="offline-map"
                style={styles.map}
                mapStyle={MAP_STYLE_URL}
                onRegionDidChange={(event) => {
                    const [longitude, latitude] = event.nativeEvent.center;
                    setCenter({latitude, longitude});
                }}>
                <Camera initialViewState={{center: [mapStart.longitude, mapStart.latitude], zoom: AREA_ZOOM}} />
                <GeoJSONSource id="area-to-save" data={areaOutline(areaAround(target))}>
                    <Layer id="area-fill" type="fill" style={{fillColor: colors.accent, fillOpacity: 0.12}} />
                    <Layer id="area-edge" type="line" style={{lineColor: colors.accent, lineWidth: 2}} />
                </GeoJSONSource>
            </Map>
            <View style={styles.panel}>
                <Text style={styles.hint}>
                    Move the map to choose the area: {AREA_RADIUS_KM} km around the center.
                </Text>
                {savedArea.data && (
                    <Text style={styles.saved}>Saved area from {formatMoment(savedArea.data.savedAt)}</Text>
                )}
                {download ? (
                    <>
                        <Text style={styles.progress} testID="area-progress">
                            Saving… {Math.floor(download.percentage)}%
                        </Text>
                        {download.problem && <Text style={styles.problem}>Waiting for the connection…</Text>}
                        <Button label="Cancel" variant="secondary" onPress={() => void cancelAreaDownload()} />
                    </>
                ) : (
                    <Button
                        label="Save this area"
                        onPress={() => askAndSave(target)}
                        disabled={!online}
                        testID="save-area"
                    />
                )}
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: colors.background,
    },
    map: {
        flex: 1,
    },
    panel: {
        gap: 8,
        padding: 16,
    },
    hint: {
        color: colors.text,
        fontSize: 14,
    },
    saved: {
        color: colors.textMuted,
        fontSize: 13,
    },
    progress: {
        color: colors.text,
        fontSize: 15,
        textAlign: 'center',
    },
    problem: {
        color: colors.warning,
        fontSize: 13,
        textAlign: 'center',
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
});
