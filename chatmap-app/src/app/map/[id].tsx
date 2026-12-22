import {useQuery} from '@tanstack/react-query';
import {requestRecordingPermissionsAsync} from 'expo-audio';
import {Camera} from 'expo-camera';
import {router, Stack, useLocalSearchParams} from 'expo-router';
import {useHeaderHeight} from 'expo-router/react-navigation';
import {useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {showPermissionAlert} from '@/components/ui';
import {allowedActions, INITIAL_CONVERSATION} from '@/features/bot/conversation';
import {AudioRecorderBar, type AudioCapture} from '@/features/capture/audio-recorder';
import {CameraModal, type CameraCapture} from '@/features/capture/camera-modal';
import {sendChatInput, type ChatInput} from '@/features/chat/chat-actions';
import {ChatBubble, HistoryPointBubble} from '@/features/chat/chat-bubbles';
import {readChat} from '@/features/chat/chat-db';
import {buildChatItems, type ChatItem} from '@/features/chat/chat-view';
import {historyCutoff, historyPointsNotOnThePhone, useHistory} from '@/features/chat/history';
import {InputBar} from '@/features/chat/input-bar';
import {LocationPicker} from '@/features/location/location-picker';
import {nameOf} from '@/features/maps/maps';
import type {HistoryPoint} from '@/lib/api';
import {useIsOnline} from '@/lib/connectivity';
import {localQueryOptions} from '@/lib/db';
import {queryKeys} from '@/lib/query';

export {RouteErrorBoundary as ErrorBoundary} from '@/components/ui';

type ListEntry = {key: string; chatItem: ChatItem} | {key: string; historyPoint: HistoryPoint};

function HistoryHeader({
    online,
    loading,
    failed,
    hasMore,
    onLoadMore,
}: {
    online: boolean;
    loading: boolean;
    failed: boolean;
    hasMore: boolean;
    onLoadMore: () => void;
}) {
    if (!online) {
        return <Text style={styles.historyNote}>History is not available offline.</Text>;
    }
    if (loading) {
        return <ActivityIndicator style={styles.historyLoading} color={colors.primary} />;
    }
    if (!hasMore) {
        return null;
    }
    return (
        <Pressable onPress={onLoadMore} accessibilityRole="button" testID="load-more-history">
            <Text style={styles.historyLink}>
                {failed ? 'Could not load your history. Tap to retry.' : 'Tap to load more'}
            </Text>
        </Pressable>
    );
}

export default function MapChatScreen() {
    const {id: mapId} = useLocalSearchParams<{id: string}>();
    const online = useIsOnline();
    const headerHeight = useHeaderHeight();
    const chat = useQuery(localQueryOptions(queryKeys.localChat(mapId), (db) => readChat(db, mapId)));
    const [historyBefore] = useState(() => historyCutoff(Date.now()));
    const history = useHistory(mapId, historyBefore);
    const [pickingLocation, setPickingLocation] = useState(false);
    const [usingCamera, setUsingCamera] = useState(false);
    const [recordingAudio, setRecordingAudio] = useState(false);
    const [busy, setBusy] = useState(false);
    const busyNow = useRef(false);

    const data = chat.data;
    const conversation = data?.conversation?.conversation ?? INITIAL_CONVERSATION;
    const currentBot = data?.currentBot ?? null;
    const withBot = conversation.step === 'idle' ? currentBot !== null : conversation.bot !== null;

    useEffect(() => {
        if (data && !data.mapExists) {
            router.dismissTo('/');
        }
    }, [data]);

    const entries = useMemo((): ListEntry[] => {
        const chatEntries = buildChatItems(data?.rows ?? [], conversation)
            .map((chatItem) => ({key: `chat-${chatItem.id}`, chatItem}))
            .reverse();
        const historyEntries = historyPointsNotOnThePhone(history.data?.pages, data?.serverPointIds ?? []).map(
            (historyPoint) => ({key: `history-${historyPoint.id}`, historyPoint}),
        );
        return [...chatEntries, ...historyEntries];
    }, [data, conversation, history.data]);

    const send = async (input: ChatInput) => {
        if (busyNow.current) return;
        busyNow.current = true;
        setBusy(true);
        try {
            const outcome = await sendChatInput(mapId, input);
            if (outcome.mediaNotAttached && input.type === 'media') {
                Alert.alert('Not attached', `The ${input.media} could not be attached.`);
            }
        } catch (error) {
            console.warn('Could not record the message', error);
            Alert.alert('Could not send', 'Something went wrong. Try again.');
        } finally {
            busyNow.current = false;
            setBusy(false);
        }
    };

    const sendCapture = (capture: CameraCapture | AudioCapture) => {
        void send({type: 'media', media: capture.media, captureUri: capture.uri, capturedAt: capture.capturedAt});
    };

    const openCamera = async () => {
        const permission = await Camera.requestCameraPermissionsAsync();
        if (!permission.granted) {
            showPermissionAlert('camera', permission.canAskAgain);
            return;
        }
        setUsingCamera(true);
    };

    const startRecordingAudio = async () => {
        const permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) {
            showPermissionAlert('microphone', permission.canAskAgain);
            return;
        }
        setRecordingAudio(true);
    };

    const loadMoreHistory = () => {
        if (history.isFetching) return;
        if (history.data) {
            void history.fetchNextPage();
        } else {
            void history.refetch();
        }
    };

    if (!data) {
        return <ActivityIndicator style={styles.loading} color={colors.primary} />;
    }

    const hasMessages = data.rows.length > 0;
    const hasMoreHistory = history.data ? history.hasNextPage : hasMessages;

    return (
        <View style={styles.screen}>
            <Stack.Screen options={{title: nameOf(data.mapName)}} />
            <KeyboardAvoidingView style={styles.screen} behavior="padding" keyboardVerticalOffset={headerHeight}>
                <FlatList
                    testID="chat"
                    inverted
                    data={entries}
                    keyExtractor={(entry) => entry.key}
                    keyboardShouldPersistTaps="handled"
                    renderItem={({item}) =>
                        'chatItem' in item ? (
                            <ChatBubble
                                item={item.chatItem}
                                actions={{
                                    onChooseOption: (questionId, optionNumber) =>
                                        void send({type: 'choose_option', question_id: questionId, option_number: optionNumber}),
                                    onChooseRecovery: (optionNumber) =>
                                        void send({type: 'choose_recovery_option', option_number: optionNumber}),
                                }}
                            />
                        ) : (
                            <HistoryPointBubble point={item.historyPoint} />
                        )
                    }
                    ListFooterComponent={
                        hasMessages ? (
                            <HistoryHeader
                                online={online}
                                loading={history.isFetching}
                                failed={history.isError}
                                hasMore={hasMoreHistory || history.isError}
                                onLoadMore={loadMoreHistory}
                            />
                        ) : null
                    }
                />
                <View>
                    {recordingAudio ? (
                        <AudioRecorderBar
                            onRecorded={(capture) => {
                                setRecordingAudio(false);
                                sendCapture(capture);
                            }}
                            onDiscarded={() => setRecordingAudio(false)}
                        />
                    ) : (
                        <InputBar
                            allowed={allowedActions(conversation, currentBot)}
                            withBot={withBot}
                            busy={busy}
                            onSendText={(text) => void send({type: 'text', text})}
                            onShareLocation={() => setPickingLocation(true)}
                            onSkipMedia={() => void send({type: 'skip_media'})}
                            onTakePhotoOrVideo={() => void openCamera()}
                            onRecordAudio={() => void startRecordingAudio()}
                        />
                    )}
                </View>
            </KeyboardAvoidingView>
            <CameraModal
                visible={usingCamera}
                onClose={() => setUsingCamera(false)}
                onCaptured={(capture) => {
                    setUsingCamera(false);
                    sendCapture(capture);
                }}
            />
            <LocationPicker
                visible={pickingLocation}
                online={online}
                onClose={() => setPickingLocation(false)}
                onPick={(coordinates) => {
                    setPickingLocation(false);
                    void send({type: 'location', latitude: coordinates.latitude, longitude: coordinates.longitude});
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: colors.background,
    },
    loading: {
        flex: 1,
    },
    historyNote: {
        padding: 12,
        color: colors.textMuted,
        fontSize: 13,
        textAlign: 'center',
    },
    historyLoading: {
        padding: 12,
    },
    historyLink: {
        padding: 12,
        color: colors.accent,
        fontSize: 14,
        textAlign: 'center',
    },
});
