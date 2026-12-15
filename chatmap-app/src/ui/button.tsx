import {ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle} from 'react-native';

import {colors} from './theme';

export function Button({label, onPress, disabled, loading, style, testID}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    return (
        <Pressable
            testID={testID}
            onPress={onPress}
            disabled={disabled}
            style={[styles.button, disabled && styles.disabled, style]}
        >
            {loading ? <ActivityIndicator color={colors.onDark} /> : <Text style={styles.label}>{label}</Text>}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    button: {
        height: 44,
        paddingHorizontal: 20,
        borderRadius: 8,
        backgroundColor: colors.text,
        alignItems: 'center',
        justifyContent: 'center',
    },
    label: {
        color: colors.onDark,
        fontSize: 14,
        fontWeight: '600',
    },
    disabled: {
        opacity: 0.5,
    },
});
