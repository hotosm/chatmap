import {useState} from 'react';
import {StyleSheet, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Action} from '@/conversation';
import {Button} from '@/ui/button';
import {IconButton} from '@/ui/icon-button';
import {colors} from '@/ui/theme';

const chatHeart = require('@/assets/icons/chat-heart.svg');
const camera = require('@/assets/icons/camera.svg');
const microphone = require('@/assets/icons/mic.svg');

export function InputBar({allowed, onSendText, onSkipMedia, onLocation, onCamera, onMicrophone}: {
    allowed: Action[];
    onSendText: (text: string) => void;
    onSkipMedia: () => void;
    onLocation: () => void;
    onCamera: () => void;
    onMicrophone: () => void;
}) {
    const insets = useSafeAreaInsets();
    const [text, setText] = useState('');
    const canType = allowed.includes('text');

    function send() {
        onSendText(text);
        setText('');
    }

    return (
        <View>
            {allowed.includes('skip_media') && (
                <View style={styles.skip}>
                    <Button label="Continue without media" testID="skip-media" onPress={onSkipMedia} />
                </View>
            )}
            <View style={[styles.bar, {paddingBottom: insets.bottom + 10}]}>
                <IconButton
                    testID="share-location"
                    label="Share location"
                    source={chatHeart}
                    size={32}
                    disabled={!allowed.includes('location')}
                    onPress={onLocation}
                />
                <TextInput
                    testID="message-input"
                    style={[styles.input, !canType && styles.inputQuiet]}
                    value={text}
                    onChangeText={setText}
                    editable={canType}
                    multiline
                    placeholder={canType ? 'Type a message' : 'Share location, then a photo, video or audio.'}
                    placeholderTextColor="#344F7B"
                />
                {text.trim() !== '' ? (
                    <Button label="Send" testID="send-message" onPress={send} />
                ) : (
                    <>
                        <IconButton
                            testID="take-photo-or-video"
                            label="Take a photo or a video"
                            source={camera}
                            size={32}
                            disabled={!allowed.includes('media')}
                            onPress={onCamera}
                        />
                        <IconButton
                            testID="record-audio"
                            label="Record an audio"
                            source={microphone}
                            size={32}
                            disabled={!allowed.includes('media')}
                            onPress={onMicrophone}
                        />
                    </>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingTop: 10,
        paddingHorizontal: 10,
        backgroundColor: colors.surface,
    },
    input: {
        flex: 1,
        minHeight: 40,
        maxHeight: 120,
        paddingHorizontal: 16,
        paddingVertical: 8,
        fontSize: 16,
        color: colors.text,
        textAlignVertical: 'center',
        borderWidth: 1,
        borderColor: colors.textMuted,
        borderRadius: 4,
    },
    inputQuiet: {
        backgroundColor: '#BFC8D6',
        opacity: 0.5,
    },
    skip: {
        alignItems: 'flex-end',
        paddingHorizontal: 10,
        paddingBottom: 10,
    },
});
