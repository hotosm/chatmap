import {router, useLocalSearchParams} from 'expo-router';
import {Stack} from 'expo-router/stack';
import {useEffect, useRef, useSyncExternalStore} from 'react';
import {Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {MediaResult} from '@/capture';
import type {SendInput} from '@/mapping';
import {useApp} from '@/ui/app-context';
import {RecordingBar} from '@/ui/audio/recording-bar';
import {setRecordingMode} from '@/ui/audio/recording-mode';
import {Button} from '@/ui/button';
import {CaptureHost} from '@/ui/chat/capture-host';
import {ChatHeader} from '@/ui/chat/chat-header';
import {ChatItem, type ChatActions} from '@/ui/chat/chat-item';
import {InputBar} from '@/ui/chat/input-bar';
import {showPermissionNotice} from '@/ui/show-permission-notice';
import {useChat} from '@/ui/chat/use-chat';
import {colors} from '@/ui/theme';

function goHome() {
    if (router.canGoBack()) {
        router.back();
    } else {
        router.dismissTo('/');
    }
}

function Message({text, children}: {text: string; children?: React.ReactNode}) {
    return (
        <View style={styles.message}>
            <Stack.Screen options={{title: 'Map'}} />
            <Text style={styles.messageText}>{text}</Text>
            {children}
        </View>
    );
}

export default function ChatScreen() {
    const {id} = useLocalSearchParams<{id: string}>();
    const app = useApp();
    const {mapping, maps, capture, connectivity} = app;
    const insets = useSafeAreaInsets();
    const chat = useChat(app, id);
    const capturing = useSyncExternalStore(capture.subscribe, capture.current);
    const scrollRef = useRef<ScrollView>(null);
    const stickToBottom = useRef(true);
    const wasReady = useRef(false);
    // The sizes React Native reports for the chat, to scroll to its end by them: the history grows in several
    // steps as it loads, and the end the native view computes can be one step behind
    const contentHeight = useRef(0);
    const viewHeight = useRef(0);

    useEffect(() => {
        setRecordingMode(false).catch((error: unknown) => console.warn('Setting the audio mode failed', error));
    }, []);

    useEffect(() => {
        void mapping.open(id);

        return () => mapping.close(id);
    }, [mapping, id]);

    const status = chat?.status ?? null;

    useEffect(() => {
        if (status === 'ready') {
            wasReady.current = true;
        } else if (status === 'missing' && wasReady.current) {
            goHome();
        }
    }, [status]);

    async function send(input: SendInput): Promise<boolean> {
        stickToBottom.current = true;

        try {
            await mapping.send(id, input);

            return true;
        } catch (error) {
            console.error('Sending to the chat failed', error);
            Alert.alert('Not saved', 'What you sent could not be saved on this device.');

            return false;
        }
    }

    async function shareLocation() {
        const result = await capture.location();

        if (result.kind === 'captured') {
            await send({type: 'location', latitude: result.latitude, longitude: result.longitude});
        }
    }

    async function shareMedia(capturingMedia: () => Promise<MediaResult>, device: 'camera' | 'microphone') {
        const result = await capturingMedia();

        if (result.kind === 'no_permission') {
            showPermissionNotice(device, result.can_ask_again, capture.openSettings);
        } else if (result.kind === 'captured' && (await send({type: 'media', media: result.media, file: result.file}))) {
            await capture.release(result.file);
        }
    }

    const actions: ChatActions = {
        choose: (questionId, optionNumber) => void send({type: 'choose_option', question_id: questionId, option_number: optionNumber}),
        chooseRecovery: (optionNumber) => void send({type: 'choose_recovery_option', option_number: optionNumber}),
        loadMore: () => {
            stickToBottom.current = false;
            void mapping.loadMore(id);
        },
        reload: () => void mapping.open(id),
        dismiss: (pointId) => void mapping.dismiss(id, pointId),
        discard: (pointId) => void mapping.dismiss(id, pointId),
        retry: (pointId) => void mapping.retry(pointId),
    };

    // Opening the chat, a new message and the keyboard all leave the last messages in view.
    // On the next frame: React reports the new size before the native view has applied it, and a scroll ordered
    // in between is cut to the old size
    function keepAtTheEnd() {
        if (!stickToBottom.current) {
            return;
        }

        requestAnimationFrame(() => {
            scrollRef.current?.scrollTo({y: Math.max(0, contentHeight.current - viewHeight.current), animated: false});
        });
    }

    if (chat === null) {
        return <View style={styles.chat} />;
    }

    if (chat.status === 'missing') {
        return (
            <Message text="This map is not in your list anymore.">
                <Button label="Back to my maps" testID="back-to-maps" onPress={() => router.dismissTo('/')} />
            </Message>
        );
    }

    if (chat.status === 'not_ready') {
        return (
            <Message text="Getting this map ready…">
                <Button label="Try again" testID="refresh-map" onPress={() => void maps.refresh()} />
            </Message>
        );
    }

    return (
        // The window no longer resizes for the keyboard on Android, so the field would stay under it
        <KeyboardAvoidingView behavior="padding" style={styles.chat} testID="chat">
            <Stack.Screen options={{headerShown: false}} />
            <ScrollView
                ref={scrollRef}
                contentContainerStyle={[styles.items, {paddingTop: insets.top + 70}]}
                onLayout={(event) => {
                    viewHeight.current = event.nativeEvent.layout.height;
                    keepAtTheEnd();
                }}
                onContentSizeChange={(_, height) => {
                    contentHeight.current = height;
                    keepAtTheEnd();
                }}
            >
                {chat.items.map((item) => (
                    <ChatItem key={item.key} item={item} actions={actions} />
                ))}
            </ScrollView>
            <ChatHeader onLogoPress={goHome} />
            {capturing?.kind === 'audio' ? (
                <RecordingBar request={capturing} capture={capture} />
            ) : (
                <InputBar
                    allowed={chat.allowed}
                    onSendText={(text) => void send({type: 'text', text})}
                    onSkipMedia={() => void send({type: 'skip_media'})}
                    onLocation={() => void shareLocation()}
                    onCamera={() => void shareMedia(() => capture.photoOrVideo(), 'camera')}
                    onMicrophone={() => void shareMedia(() => capture.audio(), 'microphone')}
                />
            )}
            <CaptureHost capture={capture} connectivity={connectivity} />
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    chat: {
        flex: 1,
        backgroundColor: colors.background,
    },
    items: {
        paddingHorizontal: 20,
        paddingBottom: 10,
        gap: 24,
    },
    message: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
        backgroundColor: colors.background,
    },
    messageText: {
        color: colors.textMuted,
        fontSize: 14,
    },
});
