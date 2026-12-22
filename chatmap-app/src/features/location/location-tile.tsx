import {Image} from 'expo-image';
import {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';

import {MAP_USER_AGENT, OSM_ATTRIBUTION, TILE_SIZE, tileOf, type Coordinates} from './map-page';

const BUBBLE_ZOOM = 16;
const SHOWN_SIZE = 200;
const PIN_SIZE = 22;

export function LocationTile({latitude, longitude}: Coordinates) {
    const [failed, setFailed] = useState(false);
    const tile = tileOf({latitude, longitude}, BUBBLE_ZOOM);
    const scale = SHOWN_SIZE / TILE_SIZE;

    if (failed) {
        return (
            <Text style={styles.coordinates}>
                {latitude.toFixed(5)}, {longitude.toFixed(5)}
            </Text>
        );
    }

    return (
        <View style={styles.frame}>
            <Image
                source={{uri: tile.url, headers: {'User-Agent': MAP_USER_AGENT}}}
                style={styles.tile}
                onError={() => setFailed(true)}
            />
            <View
                style={[
                    styles.pin,
                    {left: tile.offsetX * scale - PIN_SIZE / 2, top: tile.offsetY * scale - PIN_SIZE / 2},
                ]}
            />
            <Text style={styles.attribution}>{OSM_ATTRIBUTION}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    frame: {
        width: SHOWN_SIZE,
        height: SHOWN_SIZE,
        borderRadius: 8,
        overflow: 'hidden',
        backgroundColor: colors.surfaceAlt,
    },
    tile: {
        width: SHOWN_SIZE,
        height: SHOWN_SIZE,
    },
    pin: {
        position: 'absolute',
        width: PIN_SIZE,
        height: PIN_SIZE,
        borderRadius: PIN_SIZE / 2,
        borderWidth: 3,
        borderColor: colors.background,
        backgroundColor: colors.primary,
    },
    attribution: {
        position: 'absolute',
        right: 0,
        bottom: 0,
        paddingHorizontal: 4,
        fontSize: 9,
        color: colors.text,
        backgroundColor: 'rgba(255, 255, 255, 0.8)',
    },
    coordinates: {
        color: colors.text,
        fontSize: 14,
    },
});
