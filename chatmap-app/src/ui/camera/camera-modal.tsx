import {CameraView, type CameraMode} from 'expo-camera';
import {Image} from 'expo-image';
import {useEffect, useRef, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {VIDEO_LIMIT_SECONDS, type Capture, type CaptureRequest} from '@/capture';
import {formatDuration} from '@/ui/chat/format-duration';
import {showPermissionNotice} from '@/ui/show-permission-notice';

import {secondsLeft} from './seconds-left';

const closeIcon = require('@/assets/icons/x-lg-white.svg');

type PhotoOrVideoRequest = Extract<CaptureRequest, {kind: 'photo_or_video'}>;

function TimeLeft({since}: {since: number}) {
    const [now, setNow] = useState(since);

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 250);

        return () => clearInterval(timer);
    }, []);

    return (
        <View style={styles.timer}>
            <View style={styles.recordingDot} />
            <Text style={styles.timerText} testID="video-time-left">
                {formatDuration(secondsLeft(now - since, VIDEO_LIMIT_SECONDS))}
            </Text>
        </View>
    );
}

function ModeOption({label, selected, onPress, testID}: {label: string; selected: boolean; onPress: () => void; testID: string}) {
    return (
        <Pressable testID={testID} hitSlop={8} onPress={onPress}>
            <Text style={[styles.mode, selected && styles.modeSelected]}>{label}</Text>
        </Pressable>
    );
}

function shutterStyle(mode: CameraMode, recording: boolean) {
    if (mode === 'picture') {
        return styles.shutterInner;
    }

    return recording ? styles.shutterStop : styles.shutterRecord;
}

export function CameraModal({request, capture}: {request: PhotoOrVideoRequest; capture: Capture}) {
    const insets = useSafeAreaInsets();
    const cameraRef = useRef<CameraView>(null);
    const discardRecording = useRef(false);
    const [cameraReady, setCameraReady] = useState(false);
    const [mode, setMode] = useState<CameraMode>('picture');
    const [recordingSince, setRecordingSince] = useState<number | null>(null);
    const recording = recordingSince !== null;

    useEffect(
        () => () => {
            discardRecording.current = true;
            cameraRef.current?.stopRecording();
        },
        [],
    );

    async function selectMode(next: CameraMode) {
        if (next === 'video') {
            const permission = await capture.microphoneForVideo();

            if (!permission.granted) {
                showPermissionNotice('microphone', permission.can_ask_again, capture.openSettings);

                return;
            }
        }

        setMode(next);
    }

    async function takePicture() {
        try {
            const picture = await cameraRef.current?.takePictureAsync();

            if (picture) {
                request.finish({kind: 'captured', media: 'photo', file: picture.uri});
            }
        } catch (error) {
            console.error('Error getting the picture', error);
        }
    }

    async function recordVideo() {
        setRecordingSince(Date.now());

        try {
            const video = await cameraRef.current?.recordAsync({maxDuration: VIDEO_LIMIT_SECONDS});

            if (video && discardRecording.current) {
                void capture.release(video.uri);
            } else if (video) {
                request.finish({kind: 'captured', media: 'video', file: video.uri});
            }
        } catch (error) {
            console.error('Error recording the video', error);
        } finally {
            setRecordingSince(null);
        }
    }

    function pressShutter() {
        if (mode === 'picture') {
            void takePicture();
        } else if (recording) {
            cameraRef.current?.stopRecording();
        } else {
            void recordVideo();
        }
    }

    function close() {
        if (recording) {
            discardRecording.current = true;
            cameraRef.current?.stopRecording();
        }

        request.cancel();
    }

    return (
        <Modal animationType="slide" onRequestClose={close}>
            <View style={styles.camera} testID="camera">
                <CameraView
                    ref={cameraRef}
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    mode={mode}
                    onCameraReady={() => setCameraReady(true)}
                />
                <Pressable testID="close-camera" onPress={close} style={[styles.close, {top: insets.top + 12}]}>
                    <Image source={closeIcon} style={styles.closeIcon} />
                </Pressable>
                {recordingSince !== null && (
                    <View style={[styles.status, {top: insets.top + 16}]}>
                        <TimeLeft since={recordingSince} />
                    </View>
                )}
                <View style={[styles.controls, {paddingBottom: insets.bottom + 24}]}>
                    {!recording && (
                        <View style={styles.modes}>
                            <ModeOption testID="photo-mode" label="Photo" selected={mode === 'picture'} onPress={() => void selectMode('picture')} />
                            <ModeOption testID="video-mode" label="Video" selected={mode === 'video'} onPress={() => void selectMode('video')} />
                        </View>
                    )}
                    <Pressable
                        testID="shutter"
                        onPress={pressShutter}
                        disabled={!cameraReady}
                        style={[styles.shutter, !cameraReady && styles.disabled]}
                    >
                        <View style={shutterStyle(mode, recording)} />
                    </Pressable>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    camera: {
        flex: 1,
        backgroundColor: '#000',
    },
    close: {
        position: 'absolute',
        left: 12,
        padding: 8,
    },
    closeIcon: {
        width: 24,
        height: 24,
    },
    status: {
        position: 'absolute',
        left: 0,
        right: 0,
        alignItems: 'center',
    },
    timer: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: 12,
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
    },
    timerText: {
        color: '#fff',
        fontSize: 16,
        fontVariant: ['tabular-nums'],
    },
    recordingDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#F34D47',
    },
    controls: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: 'center',
    },
    modes: {
        flexDirection: 'row',
        gap: 24,
        marginBottom: 16,
    },
    mode: {
        color: 'rgba(255, 255, 255, 0.7)',
        fontSize: 14,
        fontWeight: '600',
        letterSpacing: 1,
        textTransform: 'uppercase',
    },
    modeSelected: {
        color: '#FFD60A',
    },
    shutter: {
        width: 72,
        height: 72,
        borderRadius: 36,
        borderWidth: 4,
        borderColor: '#fff',
        alignItems: 'center',
        justifyContent: 'center',
    },
    shutterInner: {
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: '#fff',
    },
    shutterRecord: {
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: '#F34D47',
    },
    shutterStop: {
        width: 28,
        height: 28,
        borderRadius: 4,
        backgroundColor: '#F34D47',
    },
    disabled: {
        opacity: 0.5,
    },
});
