import {useState} from 'react';
import {StyleSheet, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../Button';

// Keyed by question by its parent, so each question starts with an empty field
export function TextBar({onAnswer}: {onAnswer: (answer: string) => void}) {
    const insets = useSafeAreaInsets();
    const [text, setText] = useState('');

    return (
        <View style={[styles.bar, styles.textRow, {paddingBottom: insets.bottom + 10}]}>
            <TextInput
                style={styles.input}
                value={text}
                onChangeText={setText}
                multiline
                placeholder="Type your answer"
                placeholderTextColor="#71829E"
            />
            {/* Any text is an answer, as on WhatsApp: only an empty one can't be sent */}
            <Button label="Send" disabled={text.length === 0} onPress={() => onAnswer(text)}/>
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        paddingTop: 10,
        paddingHorizontal: 10,
        backgroundColor: '#fff',
    },
    textRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    input: {
        flex: 1,
        minHeight: 40,
        maxHeight: 120,
        paddingHorizontal: 16,
        paddingVertical: 8,
        fontSize: 16,
        color: '#2C3038',
        borderWidth: 1,
        borderColor: '#71829E',
        borderRadius: 4,
    },
});
