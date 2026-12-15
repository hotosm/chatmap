import {router, useLocalSearchParams} from 'expo-router';
import {Stack} from 'expo-router/stack';
import {useState} from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';

import {useApp} from '@/ui/app-context';
import {Button} from '@/ui/button';
import {joinResult} from '@/ui/join-result';
import {colors} from '@/ui/theme';

function Done({message}: {message: string}) {
    return (
        <View style={styles.container}>
            <Stack.Screen options={{title: 'Join a map'}} />
            <Text style={styles.message} testID="join-result">
                {message}
            </Text>
            <Button label="Done" testID="join-done" onPress={() => router.dismissTo('/')} />
        </View>
    );
}

export default function JoinScreen() {
    const {maps} = useApp();
    const params = useLocalSearchParams<{token?: string}>();
    const token = typeof params.token === 'string' && params.token !== '' ? params.token : null;
    const [nickname, setNickname] = useState('');
    const [sending, setSending] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [finalMessage, setFinalMessage] = useState<string | null>(null);

    if (token === null) {
        return <Done message={joinResult(null).message} />;
    }

    if (finalMessage !== null) {
        return <Done message={finalMessage} />;
    }

    const canJoin = nickname.trim().length > 0 && !sending;

    async function join() {
        if (token === null || !canJoin) {
            return;
        }

        setSending(true);
        setProblem(null);

        try {
            const result = joinResult(await maps.join(token, nickname));

            if (result.final) {
                setFinalMessage(result.message);
            } else {
                setProblem(result.message);
            }
        } catch (error) {
            console.warn('Joining a map failed', error);
            setProblem(joinResult({kind: 'unexpected'}).message);
        } finally {
            setSending(false);
        }
    }

    return (
        <View style={styles.container}>
            <Stack.Screen options={{title: 'Join a map'}} />
            <Text style={styles.label}>Choose a nickname</Text>
            <TextInput
                testID="nickname-input"
                value={nickname}
                onChangeText={setNickname}
                placeholder="Your nickname"
                autoCapitalize="words"
                returnKeyType="done"
                editable={!sending}
                onSubmitEditing={() => void join()}
                style={styles.input}
            />
            {problem !== null && <Text style={styles.error}>{problem}</Text>}
            <Button label="Join" testID="join-button" onPress={() => void join()} disabled={!canJoin} loading={sending} />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        padding: 24,
        gap: 12,
        backgroundColor: colors.background,
    },
    label: {
        color: colors.text,
        fontSize: 16,
        fontWeight: '600',
    },
    input: {
        height: 44,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: '#C4C3C5',
        borderRadius: 8,
        backgroundColor: colors.surface,
        color: colors.text,
        fontSize: 16,
    },
    message: {
        color: colors.text,
        fontSize: 16,
        textAlign: 'center',
    },
    error: {
        color: colors.danger,
        fontSize: 14,
    },
});
