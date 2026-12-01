import {useEffect, useRef, useState} from 'react';
import {Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {router, Stack, useLocalSearchParams} from 'expo-router';
import {useCameraPermissions} from 'expo-camera';
import {RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder} from 'expo-audio';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../components/Button';
import {CameraModal} from '../../components/map/CameraModal';
import {MessageInputBar, RecordingBar, SkipMediaButton} from '../../components/map/InputBar';
import {LocationPicker} from '../../components/map/LocationPicker';
import {MapHeader} from '../../components/map/MapHeader';
import {PointEntry} from '../../components/map/PointEntry';
import {setRecordingMode} from '../../components/map/recordingMode';
import {TextBar} from '../../components/map/SurveyBar';
import {useEntries} from '../../hooks/useEntries';
import {onMapsRemoved} from '../../contributor/refreshMaps';
import {useMapLookup} from '../../hooks/useMapLookup';
import {addMedia, capturePoint, continueWithoutMedia, dismissItem} from '../../queue/service';
import {nextQuestion} from '../../survey/model';
import {answerQuestion} from '../../survey/service';

function goHome() {
    if (router.canGoBack()) {
        router.back();
    } else {
        router.replace('/');
    }
}

function Notice({text, onPress}: {text: string; onPress?: () => void}) {
    return (
        <Pressable disabled={!onPress} onPress={onPress} style={styles.notice}>
            <Text style={styles.noticeText}>{text}</Text>
        </Pressable>
    );
}

export default function MapperScreen() {
    const {id} = useLocalSearchParams<{id: string}>();
    const insets = useSafeAreaInsets();
    const scrollRef = useRef<ScrollView>(null);
    const stickToBottom = useRef(true);
    // The sizes React Native reports for the chat, to scroll to its end by them: the history grows in
    // several steps as it loads, and the end the native view computes can be one step behind
    const contentHeight = useRef(0);
    const viewHeight = useRef(0);
    const [cameraOpen, setCameraOpen] = useState(false);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [recordingAudio, setRecordingAudio] = useState(false);
    const [, requestCameraPermission] = useCameraPermissions();
    const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const map = useMapLookup(id);
    const {entries, inProgress, hasOlder, status, loadingOlder, loadOlder, reload, online} = useEntries(id);

    // A point is kept on the phone with the step it reached until it is done, so it is picked up again
    // where it was left after leaving the screen or closing the app
    const question = inProgress?.survey && inProgress.step === 'answering'
        ? nextQuestion(inProgress.survey, inProgress.answers)
        : null;
    // The point that has its location and can still get its media, or go on without it
    const mediaTarget = inProgress?.step === 'located' ? inProgress.id : null;

    useEffect(
        () => onMapsRemoved((removed) => {
            if (removed.some((removal) => removal.map.mapId === id)) {
                goHome();
            }
        }),
        [id],
    );

    useEffect(() => {
        setRecordingMode(false).catch((error) => console.warn('Setting the audio mode failed', error));
    }, []);

    const sendLocation = async (latitude: number, longitude: number) => {
        setPickerOpen(false);

        try {
            stickToBottom.current = true;
            await capturePoint(id, latitude, longitude);
        } catch (error) {
            console.error('Failed to save the location:', error);
        }
    };

    const openCamera = async () => {
        const {granted} = await requestCameraPermission();
        if (!granted) {
            console.error('Camera permission denied');
            return;
        }

        setCameraOpen(true);
    };

    const startAudio = async () => {
        try {
            const {granted} = await requestRecordingPermissionsAsync();
            if (!granted) {
                console.error('Microphone permission denied');
                return;
            }

            await setRecordingMode(true);
            await recorder.prepareToRecordAsync();
            recorder.record();
            setRecordingAudio(true);
        } catch (error) {
            console.error('Failed to start the recording:', error);
        }
    };

    const saveMedia = async (uri: string) => {
        setCameraOpen(false);

        if (mediaTarget === null) {
            return;
        }

        try {
            stickToBottom.current = true;

            if (!(await addMedia(mediaTarget, uri))) {
                Alert.alert('Media not attached', 'The point was not accepted, so the media was discarded.');
            }
        } catch (error) {
            console.error('Failed to save the media:', error);
            Alert.alert('Media not saved', 'The media could not be saved on this device.');
        }
    };

    const finishAudio = (uri: string | null) => {
        setRecordingAudio(false);

        if (uri) {
            void saveMedia(uri);
        }
    };

    const skipMedia = async () => {
        if (mediaTarget === null) {
            return;
        }

        try {
            stickToBottom.current = true;
            await continueWithoutMedia(mediaTarget);
        } catch (error) {
            console.error('Failed to go on without media:', error);
        }
    };

    const answer = async (text: string, optionNumber: number | null = null) => {
        if (inProgress === null || question === null) {
            return;
        }

        try {
            stickToBottom.current = true;
            await answerQuestion(inProgress.id, question, text, optionNumber);
        } catch (error) {
            console.error('Failed to save the answer:', error);
            Alert.alert('Answer not saved', 'The answer could not be saved on this device.');
        }
    };

    // The options are numbered from 1, as the bot numbers them on WhatsApp
    const choose = (index: number) => {
        if (question?.kind === 'single_choice' && index < question.options.length) {
            void answer(question.options[index], index + 1);
        }
    };

    const showOlder = () => {
        stickToBottom.current = false;
        void loadOlder();
    };

    // Opening the chat, a new message and the keyboard all leave the last messages in view
    // On the next frame: React reports the new size before the native view has applied it, and a scroll
    // ordered in between is cut to the old size
    const keepAtTheEnd = () => {
        if (!stickToBottom.current) {
            return;
        }

        requestAnimationFrame(() => {
            scrollRef.current?.scrollTo({y: Math.max(0, contentHeight.current - viewHeight.current), animated: false});
        });
    };

    if (map.status === 'missing') {
        return (
            <View style={styles.missing}>
                <Stack.Screen options={{title: 'Map'}} />
                <Text style={styles.noticeText}>This map is not in your list anymore.</Text>
                <Button label="Back to my maps" onPress={() => router.replace('/')} />
            </View>
        );
    }

    return (
        // The window no longer resizes for the keyboard on Android, so the answer field would stay under it
        <KeyboardAvoidingView behavior="padding" style={styles.mapper}>
            <Stack.Screen options={{headerShown: false}} />
            <ScrollView
                ref={scrollRef}
                contentContainerStyle={[styles.messages, {paddingTop: insets.top + 70}]}
                onLayout={(event) => {
                    viewHeight.current = event.nativeEvent.layout.height;
                    keepAtTheEnd();
                }}
                onContentSizeChange={(_, height) => {
                    contentHeight.current = height;
                    keepAtTheEnd();
                }}
            >
                {hasOlder && (
                    <Notice text={loadingOlder ? 'Loading…' : 'Load older points'} onPress={showOlder} />
                )}
                {!online && entries.length === 0 && <Notice text="History is not available offline." />}
                {status === 'error' && <Notice text="Could not load your history. Tap to retry." onPress={() => void reload()} />}
                {status === 'forbidden' && <Notice text="You no longer have access to this map." />}
                {entries.map((entry) => (
                    <PointEntry
                        key={entry.key}
                        entry={entry}
                        onDismiss={(queueId) => void dismissItem(queueId)}
                        onChoose={choose}
                    />
                ))}
            </ScrollView>
            <MapHeader onLogoPress={goHome} />
            {recordingAudio ? (
                <RecordingBar recorder={recorder} onFinish={finishAudio} />
            ) : question?.kind === 'free_text' ? (
                <TextBar key={question.id} onAnswer={(text) => void answer(text)} />
            ) : (
                <>
                    {mediaTarget !== null && <SkipMediaButton onPress={() => void skipMedia()} />}
                    {/* A single choice question is answered in its own message, so the bar waits meanwhile */}
                    <MessageInputBar
                        waitingForAnswer={question !== null}
                        locationShared={mediaTarget !== null}
                        onLocationPress={() => setPickerOpen(true)}
                        onCameraPress={openCamera}
                        onMicrophonePress={startAudio}
                    />
                </>
            )}
            {cameraOpen && <CameraModal onClose={() => setCameraOpen(false)} onCapture={saveMedia} />}
            {pickerOpen && (
                <LocationPicker
                    online={online}
                    onClose={() => setPickerOpen(false)}
                    onPick={(latitude, longitude) => void sendLocation(latitude, longitude)}
                />
            )}
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    mapper: {
        flex: 1,
        backgroundColor: '#F7F8F9',
    },
    messages: {
        paddingHorizontal: 20,
        paddingBottom: 10,
        gap: 24,
    },
    notice: {
        paddingVertical: 8,
    },
    noticeText: {
        color: '#71829E',
        fontSize: 14,
    },
    missing: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
        backgroundColor: '#F7F8F9',
    },
});
