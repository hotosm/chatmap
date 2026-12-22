import {router, useLocalSearchParams} from 'expo-router';
import {useRef, useState} from 'react';
import {ActivityIndicator, StyleSheet, Text, TextInput} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button} from '@/components/ui';
import {joinMap, joinMessage, type JoinMessage} from '@/features/maps/maps';

export {RouteErrorBoundary as ErrorBoundary} from '@/components/ui';

export default function JoinScreen() {
    const {token} = useLocalSearchParams<{token?: string}>();
    const [nickname, setNickname] = useState('');
    const [joining, setJoining] = useState(false);
    const joiningNow = useRef(false);
    const [message, setMessage] = useState<JoinMessage | null>(() =>
        token ? null : joinMessage({kind: 'invalid_invitation'}),
    );

    const canJoin = nickname.trim().length > 0 && !joining;

    const join = async () => {
        if (!canJoin || joiningNow.current) return;
        joiningNow.current = true;
        setJoining(true);
        setMessage(null);

        try {
            const outcome = await joinMap(token ?? null, nickname);
            if (outcome.kind === 'maps_not_loaded') {
                router.replace('/error');
                return;
            }
            setMessage(joinMessage(outcome));
        } finally {
            joiningNow.current = false;
            setJoining(false);
        }
    };

    if (message?.final) {
        return (
            <SafeAreaView edges={['bottom']} style={styles.result}>
                <Text testID="join-result" style={styles.resultText}>
                    {message.text}
                </Text>
                <Button label="Done" onPress={() => router.dismissTo('/')} testID="join-done" />
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView edges={['bottom']} style={styles.screen}>
            <Text style={styles.label}>Choose the nickname the map owner will see</Text>
            <TextInput
                testID="nickname-input"
                style={styles.input}
                value={nickname}
                onChangeText={setNickname}
                placeholder="Nickname"
                autoFocus
                autoCapitalize="words"
                returnKeyType="join"
                editable={!joining}
                onSubmitEditing={() => void join()}
            />
            {message !== null && <Text style={styles.problem}>{message.text}</Text>}
            {joining ? (
                <ActivityIndicator color={colors.primary} />
            ) : (
                <Button label="Join" onPress={() => void join()} disabled={!canJoin} testID="join-button" />
            )}
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        gap: 16,
        padding: 24,
        backgroundColor: colors.background,
    },
    label: {
        color: colors.text,
        fontSize: 16,
    },
    input: {
        minHeight: 48,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 10,
        color: colors.text,
        fontSize: 16,
    },
    problem: {
        color: colors.danger,
        fontSize: 14,
    },
    result: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        padding: 24,
        backgroundColor: colors.background,
    },
    resultText: {
        color: colors.text,
        fontSize: 17,
        textAlign: 'center',
    },
});
