import {RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState} from 'expo-audio';
import {useEffect, useRef} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {IconButton} from '@/components/ui';
import {discardCapture} from '@/lib/files';

import {formatClock} from './camera-modal';

export type AudioCapture = {media: 'audio'; uri: string; capturedAt: number};

type AudioRecorderBarProps = {
    onRecorded: (capture: AudioCapture) => void;
    onDiscarded: () => void;
};

async function stopRecordingMode(): Promise<void> {
    await setAudioModeAsync({allowsRecording: false}).catch(() => undefined);
}

export function AudioRecorderBar({onRecorded, onDiscarded}: AudioRecorderBarProps) {
    const insets = useSafeAreaInsets();
    const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const state = useAudioRecorderState(recorder);
    const startedAt = useRef<number | null>(null);
    const finished = useRef(false);

    useEffect(() => {
        let active = true;

        void (async () => {
            await setAudioModeAsync({allowsRecording: true, playsInSilentMode: true});
            await recorder.prepareToRecordAsync();
            if (!active) return;
            startedAt.current = Date.now();
            recorder.record();
        })();

        return () => {
            active = false;
            if (!finished.current) {
                finished.current = true;
                void recorder
                    .stop()
                    .then(() => {
                        if (recorder.uri) discardCapture(recorder.uri);
                    })
                    .catch(() => undefined)
                    .finally(stopRecordingMode);
            }
        };
    }, [recorder]);

    const finish = async (send: boolean) => {
        if (finished.current) return;
        finished.current = true;

        await recorder.stop();
        await stopRecordingMode();

        if (send && recorder.uri) {
            onRecorded({media: 'audio', uri: recorder.uri, capturedAt: startedAt.current ?? Date.now()});
            return;
        }
        if (recorder.uri) discardCapture(recorder.uri);
        onDiscarded();
    };

    return (
        <View style={[styles.bar, {paddingBottom: insets.bottom + 10}]} testID="recording-bar">
            <IconButton
                source={require('@/assets/icons/trash.svg')}
                accessibilityLabel="Discard the audio"
                onPress={() => void finish(false)}
                size={24}
                tintColor={colors.text}
                testID="discard-recording"
            />
            <View style={styles.middle}>
                <View style={styles.dot} />
                <Text style={styles.time} testID="recording-time">
                    {formatClock(state.durationMillis / 1000)}
                </Text>
            </View>
            <IconButton
                source={require('@/assets/icons/stop-fill-red.svg')}
                accessibilityLabel="Send the audio"
                onPress={() => void finish(true)}
                size={24}
                testID="stop-recording"
            />
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 12,
        paddingVertical: 10,
        backgroundColor: colors.surface,
    },
    middle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    dot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: colors.danger,
    },
    time: {
        color: colors.text,
        fontSize: 16,
        fontVariant: ['tabular-nums'],
    },
});
