import {Camera, Map, Marker} from '@maplibre/maplibre-react-native';
import {StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {isInside, type Coordinates} from '@/features/location/area';
import {Pin} from '@/features/location/center-pin';
import {MAP_STYLE_URL} from '@/features/location/map-style';
import {useSavedArea} from '@/features/location/offline-area';
import {useIsOnline} from '@/lib/connectivity';

const VIEWER_ZOOM = 16;

export function FullScreenLocation({latitude, longitude}: Coordinates) {
    const online = useIsOnline();
    const savedArea = useSavedArea();
    const covered = savedArea.data ? isInside(savedArea.data.bounds, {latitude, longitude}) : false;

    return (
        <View style={styles.fill} testID="viewer-location">
            <Map style={styles.fill} mapStyle={MAP_STYLE_URL}>
                <Camera initialViewState={{center: [longitude, latitude], zoom: VIEWER_ZOOM}} />
                <Marker lngLat={[longitude, latitude]}>
                    <View>
                        <Pin />
                    </View>
                </Marker>
            </Map>
            {!online && !covered && (
                <Text style={styles.note}>Outside your saved area. Parts of the map may be missing.</Text>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
    },
    note: {
        padding: 10,
        color: colors.warning,
        backgroundColor: colors.warningSurface,
        textAlign: 'center',
    },
});
