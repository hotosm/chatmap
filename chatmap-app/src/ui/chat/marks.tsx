import {Image, type ImageSource} from 'expo-image';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {Mark} from '@/timeline';
import {colors} from '@/ui/theme';

const icons = {
    clock: require('@/assets/icons/clock.svg'),
    check: require('@/assets/icons/check2.svg'),
    alert: require('@/assets/icons/exclamation-circle.svg'),
};

function MarkIcon({icon, label, text}: {icon: ImageSource; label: string; text?: string}) {
    return (
        <View accessible accessibilityLabel={label} style={styles.mark}>
            <Image source={icon} contentFit="contain" style={styles.markIcon} />
            {text !== undefined && <Text style={styles.markText}>{text}</Text>}
        </View>
    );
}

export function MarkView({mark, what}: {mark: Mark; what: string}) {
    switch (mark.state) {
        case 'none':
            return null;
        case 'waiting':
            return <MarkIcon icon={icons.clock} label={`${what} sending`} />;
        case 'sent':
            return <MarkIcon icon={icons.check} label={`${what} sent`} />;
        case 'not_saved':
            return <MarkIcon icon={icons.alert} label={`${what} not saved`} text="Not saved" />;
        case 'rejected':
            return <MarkIcon icon={icons.alert} label={`${what} rejected`} />;
        case 'stuck':
            return <MarkIcon icon={icons.alert} label={`${what} could not be sent`} />;
    }
}

export type MarkActions = {
    dismiss: (pointId: string) => void;
    retry: (pointId: string) => void;
    discard: (pointId: string) => void;
};

export function AlertBelow({mark, rejection, actions}: {mark: Mark; rejection: string; actions: MarkActions}) {
    if (mark.state === 'rejected') {
        return (
            <View style={styles.alert}>
                <Text style={styles.alertText}>{rejection}</Text>
                <Pressable testID="dismiss" onPress={() => actions.dismiss(mark.point_id)}>
                    <Text style={styles.alertAction}>Dismiss</Text>
                </Pressable>
            </View>
        );
    }

    if (mark.state === 'stuck') {
        return (
            <View style={styles.alert}>
                <Text style={styles.alertText}>Could not send</Text>
                <View style={styles.alertButtons}>
                    <Pressable testID="retry" onPress={() => actions.retry(mark.point_id)}>
                        <Text style={styles.alertAction}>Retry</Text>
                    </Pressable>
                    <Pressable testID="discard" onPress={() => actions.discard(mark.point_id)}>
                        <Text style={styles.alertAction}>Discard</Text>
                    </Pressable>
                </View>
            </View>
        );
    }

    return null;
}

const styles = StyleSheet.create({
    mark: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    markIcon: {
        width: 14,
        height: 14,
    },
    markText: {
        color: colors.textMuted,
        fontSize: 12,
    },
    alert: {
        width: 204,
        gap: 4,
    },
    alertText: {
        color: colors.danger,
        fontSize: 13,
    },
    alertButtons: {
        flexDirection: 'row',
        gap: 16,
    },
    alertAction: {
        color: colors.text,
        fontSize: 13,
        fontWeight: '600',
    },
});
