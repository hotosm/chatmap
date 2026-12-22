import type * as Location from 'expo-location';
import {Linking, StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {Button} from '@/components/ui';

export function LocationPermissionMessage({
    permission,
    onAsk,
}: {
    permission: Location.LocationPermissionResponse;
    onAsk: () => void;
}) {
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

const styles = StyleSheet.create({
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
