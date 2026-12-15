import {setAudioModeAsync} from 'expo-audio';

export function setRecordingMode(allowsRecording: boolean): Promise<void> {
    return setAudioModeAsync({allowsRecording, playsInSilentMode: true});
}
