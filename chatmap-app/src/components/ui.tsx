import {Image, type ImageSource} from 'expo-image';
import {router} from 'expo-router';
import {Alert, Linking, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';

import {colors} from './theme';

export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Go back and try again.';

export function ErrorScreen({onBack}: {onBack: () => void}) {
    return (
        <View style={styles.errorScreen}>
            <Text style={styles.errorMessage}>{GENERIC_ERROR_MESSAGE}</Text>
            <Button label="Back" onPress={onBack} testID="error-back" />
        </View>
    );
}

export function RouteErrorBoundary() {
    return <ErrorScreen onBack={() => router.dismissTo('/')} />;
}

type ButtonProps = {
    label: string;
    onPress: () => void;
    variant?: 'primary' | 'secondary' | 'danger';
    disabled?: boolean;
    testID?: string;
    style?: StyleProp<ViewStyle>;
};

export function Button({label, onPress, variant = 'primary', disabled = false, testID, style}: ButtonProps) {
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityState={{disabled}}
            disabled={disabled}
            onPress={onPress}
            style={({pressed}) => [
                styles.button,
                variant === 'primary' && styles.primary,
                variant === 'secondary' && styles.secondary,
                variant === 'danger' && styles.danger,
                disabled && styles.disabled,
                pressed && !disabled && styles.pressed,
                style,
            ]}>
            <Text
                style={[
                    styles.buttonText,
                    variant === 'secondary' && styles.secondaryText,
                    variant === 'danger' && styles.dangerText,
                ]}>
                {label}
            </Text>
        </Pressable>
    );
}

type IconButtonProps = {
    source: ImageSource;
    accessibilityLabel: string;
    onPress: () => void;
    disabled?: boolean;
    size?: number;
    tintColor?: string;
    testID?: string;
    style?: StyleProp<ViewStyle>;
};

export function IconButton({
    source,
    accessibilityLabel,
    onPress,
    disabled = false,
    size = 22,
    tintColor,
    testID,
    style,
}: IconButtonProps) {
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{disabled}}
            disabled={disabled}
            onPress={onPress}
            hitSlop={6}
            style={({pressed}) => [
                styles.iconButton,
                disabled && styles.disabled,
                pressed && !disabled && styles.pressed,
                style,
            ]}>
            <Image source={source} tintColor={tintColor} style={{width: size, height: size}} contentFit="contain" />
        </Pressable>
    );
}

type PermissionDevice = 'camera' | 'microphone' | 'location';

const PERMISSION_COPY: Record<PermissionDevice, {title: string; denied: string; blocked: string}> = {
    camera: {
        title: 'Camera permission needed',
        denied: 'Allow camera access to take photos, record videos, or scan invitations.',
        blocked: 'Camera access is turned off for this app. Open your phone settings and allow Camera to continue.',
    },
    microphone: {
        title: 'Microphone permission needed',
        denied: 'Allow microphone access to record audio messages.',
        blocked:
            'Microphone access is turned off for this app. Open your phone settings and allow Microphone to continue.',
    },
    location: {
        title: 'Location permission needed',
        denied: 'Allow location access to share your current position.',
        blocked: 'Location access is turned off for this app. Open your phone settings and allow Location to continue.',
    },
};

export function showPermissionAlert(device: PermissionDevice, canAskAgain: boolean): void {
    const copy = PERMISSION_COPY[device];

    if (canAskAgain) {
        Alert.alert(copy.title, copy.denied);
        return;
    }

    Alert.alert(copy.title, copy.blocked, [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Open settings', onPress: () => void Linking.openSettings()},
    ]);
}

const styles = StyleSheet.create({
    errorScreen: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        padding: 24,
        backgroundColor: colors.background,
    },
    errorMessage: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
    button: {
        minHeight: 44,
        paddingHorizontal: 20,
        paddingVertical: 10,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primary: {
        backgroundColor: colors.primary,
    },
    secondary: {
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
    },
    danger: {
        backgroundColor: colors.dangerSurface,
        borderWidth: 1,
        borderColor: colors.danger,
    },
    buttonText: {
        color: colors.primaryText,
        fontSize: 14,
        fontWeight: '600',
    },
    secondaryText: {
        color: colors.text,
    },
    dangerText: {
        color: colors.danger,
    },
    iconButton: {
        padding: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    disabled: {
        opacity: 0.5,
    },
    pressed: {
        opacity: 0.75,
    },
});
