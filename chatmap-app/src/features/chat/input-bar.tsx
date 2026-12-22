import {useState} from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';

import {colors} from '@/components/theme';
import {Button, IconButton} from '@/components/ui';
import type {Action} from '@/features/bot/conversation';

export const WITHOUT_BOT_LABEL = 'Share location, then a photo, video or audio.';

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
    const [text, setText] = useState('');
    const hasText = text.trim().length > 0;
    const can = (action: Action) => allowed.includes(action) && !busy;

    const send = () => {
        if (!hasText || busy) return;
        onSendText(text);
        setText('');
    };

    return (
        <View style={styles.bar}>
            {can('skip_media') && (
                <Button
                    label="Continue without media"
                    variant="secondary"
                    onPress={onSkipMedia}
                    testID="skip-media"
                    style={styles.skip}
                />
            )}
            <View style={styles.row}>
                <IconButton
                    source={require('@/assets/icons/geo-alt.svg')}
                    accessibilityLabel="Share location"
                    onPress={onShareLocation}
                    disabled={!can('location')}
                    testID="share-location"
                />
                {withBot ? (
                    <TextInput
                        testID="message-input"
                        style={styles.input}
                        value={text}
                        onChangeText={setText}
                        placeholder="Type a message"
                        placeholderTextColor={colors.textMuted}
                        editable={can('text')}
                        multiline
                    />
                ) : (
                    <Text style={styles.label}>{WITHOUT_BOT_LABEL}</Text>
                )}
                {hasText ? (
                    <Button label="Send" onPress={send} disabled={busy} testID="send-message" />
                ) : (
                    <>
                        <IconButton
                            source={require('@/assets/icons/camera.svg')}
                            accessibilityLabel="Take a photo or video"
                            onPress={() => onTakePhotoOrVideo?.()}
                            disabled={!can('media') || !onTakePhotoOrVideo}
                            testID="take-photo-or-video"
                        />
                        <IconButton
                            source={require('@/assets/icons/mic.svg')}
                            accessibilityLabel="Record audio"
                            onPress={() => onRecordAudio?.()}
                            disabled={!can('media') || !onRecordAudio}
                            testID="record-audio"
                        />
                    </>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border,
        backgroundColor: colors.background,
    },
    skip: {
        marginHorizontal: 4,
        marginBottom: 6,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    input: {
        flex: 1,
        maxHeight: 120,
        minHeight: 40,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: colors.surface,
        color: colors.text,
        fontSize: 15,
    },
    label: {
        flex: 1,
        color: colors.textMuted,
        fontSize: 14,
    },
});
