import {useEffect, useState} from 'react';
import {Keyboard, StyleSheet, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button, IconButton} from '@/components/ui';
import type {Action} from '@/features/bot/conversation';

export const WITHOUT_BOT_LABEL = 'Share location, then a photo, video or audio.';

const ICON_SIZE = 24;

function useKeyboardOpen(): boolean {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        const shown = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
        const hidden = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
        return () => {
            shown.remove();
            hidden.remove();
        };
    }, []);

    return open;
}

type InputBarProps = {
    allowed: readonly Action[];
    withBot: boolean;
    busy: boolean;
    onSendText: (text: string) => void;
    onShareLocation: () => void;
    onSkipMedia: () => void;
    onTakePhotoOrVideo?: () => void;
    onRecordAudio?: () => void;
};

export function InputBar({
    allowed,
    withBot,
    busy,
    onSendText,
    onShareLocation,
    onSkipMedia,
    onTakePhotoOrVideo,
    onRecordAudio,
}: InputBarProps) {
    const insets = useSafeAreaInsets();
    const keyboardOpen = useKeyboardOpen();
    const [text, setText] = useState('');
    const canType = allowed.includes('text');
    const hasText = text.trim().length > 0;
    const can = (action: Action) => allowed.includes(action) && !busy;

    const send = () => {
        if (!hasText || busy) return;
        onSendText(text);
        setText('');
    };

    return (
        <View>
            {can('skip_media') && (
                <View style={styles.skip}>
                    <Button label="Continue without media" onPress={onSkipMedia} testID="skip-media" />
                </View>
            )}
            <View style={[styles.bar, {paddingBottom: (keyboardOpen ? 0 : insets.bottom) + 10}]}>
                <IconButton
                    source={require('@/assets/icons/chat-heart.svg')}
                    accessibilityLabel="Share location"
                    onPress={onShareLocation}
                    disabled={!can('location')}
                    size={ICON_SIZE}
                    tintColor={colors.text}
                    testID="share-location"
                />
                <TextInput
                    testID="message-input"
                    style={[styles.input, !canType && styles.inputQuiet]}
                    value={text}
                    onChangeText={setText}
                    editable={canType}
                    multiline
                    placeholder={withBot ? 'Type a message' : WITHOUT_BOT_LABEL}
                    placeholderTextColor={colors.accent}
                />
                {hasText ? (
                    <Button label="Send" onPress={send} disabled={busy} testID="send-message" />
                ) : (
                    <>
                        <IconButton
                            source={require('@/assets/icons/camera.svg')}
                            accessibilityLabel="Take a photo or video"
                            onPress={() => onTakePhotoOrVideo?.()}
                            disabled={!can('media') || !onTakePhotoOrVideo}
                            size={ICON_SIZE}
                            tintColor={colors.text}
                            testID="take-photo-or-video"
                        />
                        <IconButton
                            source={require('@/assets/icons/mic.svg')}
                            accessibilityLabel="Record audio"
                            onPress={() => onRecordAudio?.()}
                            disabled={!can('media') || !onRecordAudio}
                            size={ICON_SIZE}
                            tintColor={colors.text}
                            testID="record-audio"
                        />
                    </>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    skip: {
        alignItems: 'flex-end',
        paddingHorizontal: 10,
        paddingBottom: 10,
    },
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingTop: 10,
        paddingHorizontal: 6,
        backgroundColor: colors.surface,
    },
    input: {
        flex: 1,
        minHeight: 40,
        maxHeight: 120,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: colors.textMuted,
        borderRadius: 4,
        color: colors.text,
        fontSize: 16,
        textAlignVertical: 'center',
    },
    inputQuiet: {
        backgroundColor: colors.quietInput,
        opacity: 0.5,
    },
});
