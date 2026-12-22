import {StyleSheet, View} from 'react-native';

import {colors} from '@/components/theme';

export const PIN_SIZE = 22;

export function Pin() {
    return <View style={styles.pin} />;
}

export function CenterPin() {
    return (
        <View style={styles.center} pointerEvents="none">
            <Pin />
        </View>
    );
}

const styles = StyleSheet.create({
    center: {
        ...StyleSheet.absoluteFill,
        alignItems: 'center',
        justifyContent: 'center',
    },
    pin: {
        width: PIN_SIZE,
        height: PIN_SIZE,
        borderRadius: PIN_SIZE / 2,
        borderWidth: 3,
        borderColor: colors.surface,
        backgroundColor: colors.mapPin,
    },
});
