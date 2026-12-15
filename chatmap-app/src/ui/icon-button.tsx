import {Image, type ImageProps} from 'expo-image';
import {Pressable, StyleSheet} from 'react-native';

import {colors} from './theme';

export function IconButton({source, size, color = colors.text, disabled, onPress, testID, label}: {
    source: ImageProps['source'];
    size: number;
    color?: string;
    disabled?: boolean;
    onPress?: () => void;
    testID?: string;
    label?: string;
}) {
    return (
        <Pressable
            testID={testID}
            accessibilityLabel={label}
            disabled={disabled}
            onPress={onPress}
            style={[styles.iconButton, disabled && styles.disabled]}
        >
            <Image source={source} tintColor={color} contentFit="contain" style={{width: size, height: size}} />
        </Pressable>
    );
}

const styles = StyleSheet.create({
    iconButton: {
        padding: 8,
    },
    disabled: {
        opacity: 0.5,
    },
});
