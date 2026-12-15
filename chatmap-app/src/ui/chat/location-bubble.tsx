import {Image} from 'expo-image';
import {StyleSheet, View, type ImageStyle} from 'react-native';

import {tileUrl} from './tile-url';

const tileHeaders = process.env.EXPO_OS === 'web' ? undefined : {'User-Agent': 'chatmap-app/1.0.0'};

export function LocationPicture({latitude, longitude}: {latitude: number; longitude: number}) {
    return (
        <View>
            <Image source={{uri: tileUrl(longitude, latitude), headers: tileHeaders}} style={styles.picture as ImageStyle} />
            <View style={styles.pin}>
                <View style={styles.pinHead} />
                <View style={styles.pinStem} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    picture: {
        width: '100%',
        aspectRatio: 1,
        borderRadius: 3,
    },
    pin: {
        position: 'absolute',
        top: 84,
        left: 88,
    },
    pinHead: {
        width: 20,
        height: 20,
        borderRadius: 10,
        backgroundColor: '#F34D47',
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.1)',
    },
    pinStem: {
        width: 2,
        height: 10,
        marginLeft: 9,
        backgroundColor: '#F34D47',
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.1)',
    },
});
