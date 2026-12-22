import {Camera, CameraView} from 'expo-camera';
import {useEffect, useRef, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {IconButton, showPermissionAlert} from '@/components/ui';
import {discardCapture} from '@/lib/files';

export type CameraCapture = {media: 'photo' | 'video'; uri: string; capturedAt: number};

type CameraModalProps = {
    visible: boolean;
    onClose: () => void;
    onCaptured: (capture: CameraCapture) => void;
};

export const LONGEST_VIDEO_SECONDS = 30;

const CLOCK_TICK_MS = 250;

export function formatClock(totalSeconds: number): string {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function CameraContent({onClose, onCaptured}: Omit<CameraModalProps, 'visible'>) {
    const camera = useRef<CameraView>(null);
    const [mode, setMode] = useState<'picture' | 'video'>('picture');
    const [ready, setReady] = useState(false);
    const [recordingSince, setRecordingSince] = useState<number | null>(null);
    const [secondsLeft, setSecondsLeft] = useState(LONGEST_VIDEO_SECONDS);
    const discardRecording = useRef(false);
    const busy = useRef(false);

    useEffect(() => {
        if (recordingSince === null) return undefined;
        const timer = setInterval(() => {
            setSecondsLeft(LONGEST_VIDEO_SECONDS - (Date.now() - recordingSince) / 1000);
        }, CLOCK_TICK_MS);
        return () => clearInterval(timer);
    }, [recordingSince]);

    const takePhoto = async () => {
        if (!camera.current || busy.current) return;
        busy.current = true;
        try {
            const capturedAt = Date.now();
            const photo = await camera.current.takePictureAsync({quality: 0.8});
            onCaptured({media: 'photo', uri: photo.uri, capturedAt});
        } finally {
            busy.current = false;
        }
    };

    const recordVideo = async () => {
        if (!camera.current || busy.current) return;
        busy.current = true;
        discardRecording.current = false;
        const startedAt = Date.now();
        setSecondsLeft(LONGEST_VIDEO_SECONDS);
        setRecordingSince(startedAt);

        try {
            const video = await camera.current.recordAsync({maxDuration: LONGEST_VIDEO_SECONDS});
            if (!video?.uri) return;
            if (discardRecording.current) {
                discardCapture(video.uri);
            } else {
                onCaptured({media: 'video', uri: video.uri, capturedAt: startedAt});
            }
        } finally {
            setRecordingSince(null);
            busy.current = false;
        }
    };

    const switchToVideo = async () => {
        const microphone = await Camera.requestMicrophonePermissionsAsync();
        if (!microphone.granted) {
            showPermissionAlert('microphone', microphone.canAskAgain);
            return;
        }
        setMode('video');
    };

    const close = () => {
        if (recordingSince !== null) {
            discardRecording.current = true;
            camera.current?.stopRecording();
        }
        onClose();
    };

    const recording = recordingSince !== null;
    const shutterLabel =
        mode === 'picture' ? 'Take the photo' : recording ? 'Stop recording the video' : 'Start recording the video';

    const pressShutter = () => {
        if (mode === 'picture') {
            void takePhoto();
        } else if (recording) {
            camera.current?.stopRecording();
        } else {
            void recordVideo();
        }
    };

    return (
        <View style={styles.screen} testID="camera">
            <CameraView
                ref={camera}
                style={styles.preview}
                facing="back"
                mode={mode}
                onCameraReady={() => setReady(true)}
            />
            <SafeAreaView style={styles.overlay} pointerEvents="box-none">
                <View style={styles.topRow}>
                    <IconButton
                        source={require('@/assets/icons/x-lg-white.svg')}
                        accessibilityLabel="Close the camera"
                        onPress={close}
                        testID="close-camera"
                    />
                    {recording && (
                        <Text style={styles.timeLeft} testID="video-time-left">
                            {formatClock(secondsLeft)}
                        </Text>
                    )}
                </View>
                <View style={styles.bottomRow}>
                    <Pressable
                        testID="video-mode"
                        accessibilityRole="button"
                        accessibilityLabel={mode === 'picture' ? 'Switch to video' : 'Switch to photo'}
                        disabled={recording}
                        onPress={() => (mode === 'picture' ? void switchToVideo() : setMode('picture'))}
                        style={[styles.modeButton, recording && styles.disabled]}>
                        <Text style={styles.modeText}>{mode === 'picture' ? 'Video' : 'Photo'}</Text>
                    </Pressable>
                    <Pressable
                        testID="shutter"
                        accessibilityRole="button"
                        accessibilityLabel={shutterLabel}
                        accessibilityState={{disabled: !ready}}
                        disabled={!ready}
                        onPress={pressShutter}
                        style={[styles.shutter, mode === 'video' && styles.shutterVideo, !ready && styles.disabled]}>
                        {recording && <View style={styles.stopSquare} />}
                    </Pressable>
                    <View style={styles.modeButton} />
                </View>
            </SafeAreaView>
        </View>
    );
}

export function CameraModal({visible, onClose, onCaptured}: CameraModalProps) {
    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            {visible && <CameraContent onClose={onClose} onCaptured={onCaptured} />}
        </Modal>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: '#000000',
    },
    preview: {
        flex: 1,
    },
    overlay: {
        ...StyleSheet.absoluteFill,
        justifyContent: 'space-between',
    },
    topRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 12,
    },
    timeLeft: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 6,
        overflow: 'hidden',
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
        backgroundColor: colors.darkOverlay,
    },
    bottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        paddingVertical: 24,
    },
    modeButton: {
        width: 72,
        alignItems: 'center',
    },
    modeText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
    },
    shutter: {
        width: 72,
        height: 72,
        borderRadius: 36,
        borderWidth: 4,
        borderColor: '#FFFFFF',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255, 255, 255, 0.3)',
    },
    shutterVideo: {
        backgroundColor: colors.recording,
    },
    stopSquare: {
        width: 24,
        height: 24,
        borderRadius: 4,
        backgroundColor: '#FFFFFF',
    },
    disabled: {
        opacity: 0.4,
    },
});
