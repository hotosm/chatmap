import {StaticMapImageManager} from '@maplibre/maplibre-react-native';
import {useQuery} from '@tanstack/react-query';
import {Image} from 'expo-image';
import {StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {useIsOnline} from '@/lib/connectivity';

import type {Coordinates} from './area';
import {CenterPin} from './center-pin';
import {MAP_ATTRIBUTION, MAP_STYLE_URL} from './map-style';

const BUBBLE_ZOOM = 15;
const SHOWN_SIZE = 200;

export function LocationTile({latitude, longitude}: Coordinates) {
    const online = useIsOnline();
    const picture = useQuery({
        queryKey: ['map-picture', latitude, longitude, online],
        queryFn: () =>
            StaticMapImageManager.createImage({
                mapStyle: MAP_STYLE_URL,
                center: [longitude, latitude],
                zoom: BUBBLE_ZOOM,
                width: SHOWN_SIZE,
                height: SHOWN_SIZE,
                output: 'file',
            }),
        networkMode: 'always',
        retry: false,
        staleTime: Infinity,
    });

    return (
        <View style={styles.frame}>
            {picture.data ? (
                <Image source={{uri: picture.data}} style={styles.picture} />
            ) : (
                <Text style={styles.coordinates}>
                    {latitude.toFixed(5)}, {longitude.toFixed(5)}
                </Text>
            )}
            <CenterPin />
            <Text style={styles.attribution}>{MAP_ATTRIBUTION}</Text>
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
    picture: {
        width: SHOWN_SIZE,
        height: SHOWN_SIZE,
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
        padding: 8,
        color: colors.textMuted,
        fontSize: 12,
    },
});
