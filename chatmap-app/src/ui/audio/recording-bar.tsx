import {RecordingPresets, useAudioRecorder, useAudioRecorderState} from 'expo-audio';
import {useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Capture, CaptureRequest} from '@/capture';
import {formatDuration} from '@/ui/chat/format-duration';
import {IconButton} from '@/ui/icon-button';
import {colors} from '@/ui/theme';

import {recordingOutcome} from './recording-outcome';
import {setRecordingMode} from './recording-mode';

const icons = {
    stop: require('@/assets/icons/stop-fill-red.svg'),
    trash: require('@/assets/icons/trash.svg'),
};

type AudioRequest = Extract<CaptureRequest, {kind: 'audio'}>;

export function RecordingBar({request, capture}: {request: AudioRequest; capture: Capture}) {
    const insets = useSafeAreaInsets();
    const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const {durationMillis} = useAudioRecorderState(recorder);
    const [stopping, setStopping] = useState(false);
    const ended = useRef(false);

    useEffect(() => {
        let active = true;
        ended.current = false;

        async function start() {
            try {
                await setRecordingMode(true);
                await recorder.prepareToRecordAsync();

                if (active) {
                    recorder.record();
                }
            } catch (error) {
                console.error('Failed to start the recording:', error);
                request.cancel();
            }
        }

        void start();

        return () => {
            active = false;

            if (!ended.current) {
                ended.current = true;
                void recorder
                    .stop()
                    .then(() => (recorder.uri === null ? undefined : capture.release(recorder.uri)))
                    .catch((error: unknown) => console.warn('Stopping an abandoned recording failed', error))
                    .finally(() => void setRecordingMode(false));
            }
        };
    }, [recorder, request, capture]);

    async function stop(keep: boolean) {
        if (ended.current) {
            return;
        }

        ended.current = true;
        setStopping(true);

        try {
            await recorder.stop();
            await setRecordingMode(false);
        } catch (error) {
            console.error('Failed to stop the recording:', error);
        }

        const {result, discard} = recordingOutcome(keep, recorder.uri);

        if (discard !== null) {
            await capture.release(discard);
        }

        request.finish(result);
    }

    return (
        <View style={[styles.bar, {paddingBottom: insets.bottom + 10}]} testID="recording-bar">
            <IconButton testID="discard-recording" label="Discard the recording" source={icons.trash} size={28} disabled={stopping} onPress={() => void stop(false)} />
            <View style={styles.recording}>
                <View style={styles.dot} />
                <Text style={styles.time} testID="recording-time">
                    {formatDuration(durationMillis / 1000)}
                </Text>
                <Text style={styles.label}>Recording…</Text>
            </View>
            <IconButton
                testID="stop-recording"
                label="Stop and send the recording"
                source={icons.stop}
                size={32}
                color="#F34D47"
                disabled={stopping}
                onPress={() => void stop(true)}
            />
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
    recording: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 40,
        paddingHorizontal: 8,
    },
    dot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#F34D47',
    },
    time: {
        color: colors.text,
        fontSize: 16,
        fontVariant: ['tabular-nums'],
    },
    label: {
        color: colors.textMuted,
        fontSize: 14,
    },
});
