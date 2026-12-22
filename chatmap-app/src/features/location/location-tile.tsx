import {Image} from 'expo-image';
import {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';

import {centeredTiles, MAP_USER_AGENT, OSM_ATTRIBUTION, TILE_SIZE, type Coordinates} from './map-page';

const BUBBLE_ZOOM = 16;
const SHOWN_SIZE = 200;
const PIN_SIZE = 22;

export function LocationTile({latitude, longitude}: Coordinates) {
    const [failed, setFailed] = useState(false);

    if (failed) {
        return (
            <Text style={styles.coordinates}>
                {latitude.toFixed(5)}, {longitude.toFixed(5)}
            </Text>
        );
    }

    return (
        <View style={styles.frame}>
            {centeredTiles({latitude, longitude}, BUBBLE_ZOOM, SHOWN_SIZE).map((tile) => (
                <Image
                    key={tile.url}
                    source={{uri: tile.url, headers: {'User-Agent': MAP_USER_AGENT}}}
                    style={[styles.tile, {left: tile.left, top: tile.top}]}
                    onError={() => setFailed(true)}
                />
            ))}
            <View style={styles.pin} />
            <Text style={styles.attribution}>{OSM_ATTRIBUTION}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    frame: {
        width: SHOWN_SIZE,
        height: SHOWN_SIZE,
        borderRadius: 3,
        overflow: 'hidden',
        backgroundColor: colors.surfaceAlt,
    },
    tile: {
        position: 'absolute',
        width: TILE_SIZE,
        height: TILE_SIZE,
    },
    pin: {
        position: 'absolute',
        left: SHOWN_SIZE / 2 - PIN_SIZE / 2,
        top: SHOWN_SIZE / 2 - PIN_SIZE / 2,
        width: PIN_SIZE,
        height: PIN_SIZE,
        borderRadius: PIN_SIZE / 2,
        borderWidth: 3,
        borderColor: colors.surface,
        backgroundColor: colors.mapPin,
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
