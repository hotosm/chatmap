import {keepPreviousData, useQuery} from '@tanstack/react-query';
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
import {ChatBubble} from '@/features/chat/chat-bubbles';
import {readChat} from '@/features/chat/chat-db';
import {buildChatItems} from '@/features/chat/chat-view';
import {InputBar} from '@/features/chat/input-bar';
import {LocationPicker} from '@/features/location/location-picker';
import {nameOf} from '@/features/maps/maps';
import {MediaViewer, type ViewableMedia} from '@/features/viewer/media-viewer';
import {useIsOnline} from '@/lib/connectivity';
import {localQueryOptions} from '@/lib/db';
import {queryKeys} from '@/lib/query';

export {RouteErrorBoundary as ErrorBoundary} from '@/components/ui';

const POINTS_PER_PAGE = 10;

export default function MapChatScreen() {
    const {id: mapId} = useLocalSearchParams<{id: string}>();
    const online = useIsOnline();
    const headerHeight = useHeaderHeight();
    const [shownPoints, setShownPoints] = useState(POINTS_PER_PAGE);
    const chat = useQuery({
        ...localQueryOptions([...queryKeys.localChat(mapId), shownPoints], (db) => readChat(db, mapId, shownPoints)),
        placeholderData: keepPreviousData,
    });
    const [pickingLocation, setPickingLocation] = useState(false);
    const [usingCamera, setUsingCamera] = useState(false);
    const [viewing, setViewing] = useState<ViewableMedia | null>(null);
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

    const items = useMemo(() => buildChatItems(data?.rows ?? [], conversation).reverse(), [data, conversation]);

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

    if (!data) {
        return <ActivityIndicator style={styles.loading} color={colors.primary} />;
    }

    return (
        <View style={styles.screen}>
            <Stack.Screen options={{title: nameOf(data.mapName)}} />
            <KeyboardAvoidingView style={styles.screen} behavior="padding" keyboardVerticalOffset={headerHeight}>
                <FlatList
                    testID="chat"
                    inverted
                    data={items}
                    keyExtractor={(item) => item.id}
                    keyboardShouldPersistTaps="handled"
                    renderItem={({item}) => (
                        <ChatBubble
                            item={item}
                            actions={{
                                onChooseOption: (questionId, optionNumber) =>
                                    void send({type: 'choose_option', question_id: questionId, option_number: optionNumber}),
                                onChooseRecovery: (optionNumber) =>
                                    void send({type: 'choose_recovery_option', option_number: optionNumber}),
                                onOpenMedia: setViewing,
                            }}
                        />
                    )}
                    ListFooterComponent={
                        data.hasOlder ? (
                            <Pressable
                                onPress={() => setShownPoints((shown) => shown + POINTS_PER_PAGE)}
                                accessibilityRole="button"
                                testID="load-more-history">
                                <Text style={styles.loadMore}>Tap to load more</Text>
                            </Pressable>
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
            <MediaViewer item={viewing} onClose={() => setViewing(null)} />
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
    loadMore: {
        padding: 12,
        color: colors.accent,
        fontSize: 14,
        textAlign: 'center',
    },
});
