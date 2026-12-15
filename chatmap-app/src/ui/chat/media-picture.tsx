import {useAudioPlayer, useAudioPlayerStatus} from 'expo-audio';
import {Image} from 'expo-image';
import {useVideoPlayer, VideoView} from 'expo-video';
import {useEffect, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {MediaKind} from '@/conversation';
import type {MediaSource} from '@/timeline';
import {colors} from '@/ui/theme';

import {formatDuration} from './format-duration';
import {useMediaSource, type PlayableSource} from './use-media-source';

const icons = {
    play: require('@/assets/icons/play-fill.svg'),
    pause: require('@/assets/icons/pause-fill.svg'),
};

function VideoPlayback({source}: {source: PlayableSource}) {
    const player = useVideoPlayer(source, (created) => created.play());

    return <VideoView player={player} nativeControls contentFit="contain" style={[styles.picture, styles.video]} />;
}

function VideoContent({source}: {source: PlayableSource}) {
    const [started, setStarted] = useState(false);

    if (started) {
        return <VideoPlayback source={source} />;
    }

    return (
        <Pressable accessibilityLabel="Play video" onPress={() => setStarted(true)} style={[styles.picture, styles.video]}>
            <Image source={icons.play} tintColor="#fff" style={styles.videoPlay} />
        </Pressable>
    );
}

function AudioControls({playing, progress, label, onPress}: {
    playing: boolean;
    progress: number;
    label: string;
    onPress: () => void;
}) {
    return (
        <View style={styles.audio}>
            <Pressable accessibilityLabel={playing ? 'Pause audio' : 'Play audio'} hitSlop={8} onPress={onPress}>
                <Image source={playing ? icons.pause : icons.play} tintColor={colors.text} style={styles.audioButton} />
            </Pressable>
            <View style={styles.audioTrack}>
                <View style={[styles.audioProgress, {width: `${Math.min(progress, 1) * 100}%`}]} />
            </View>
            <Text style={styles.audioTime}>{label}</Text>
        </View>
    );
}

function AudioPlayback({source}: {source: PlayableSource}) {
    const player = useAudioPlayer(source);
    const status = useAudioPlayerStatus(player);

    useEffect(() => {
        player.play();
    }, [player]);

    useEffect(() => {
        if (status.didJustFinish) {
            player.pause();
            void player.seekTo(0);
        }
    }, [player, status.didJustFinish]);

    const progress = status.duration > 0 ? status.currentTime / status.duration : 0;
    const shown = status.playing || status.currentTime > 0 ? status.currentTime : status.duration;

    return (
        <AudioControls
            playing={status.playing}
            progress={progress}
            label={formatDuration(shown)}
            onPress={() => (status.playing ? player.pause() : player.play())}
        />
    );
}

function AudioContent({source}: {source: PlayableSource}) {
    const [started, setStarted] = useState(false);

    if (started) {
        return <AudioPlayback source={source} />;
    }

    return <AudioControls playing={false} progress={0} label="Audio" onPress={() => setStarted(true)} />;
}

function Unavailable({text}: {text: string}) {
    return (
        <View style={[styles.picture, styles.unavailable]}>
            <Text style={styles.unavailableText}>{text}</Text>
        </View>
    );
}

export function MediaPicture({media, source}: {media: MediaKind; source: MediaSource}) {
    const resolved = useMediaSource(source);

    if (resolved.state === 'unavailable') {
        return <Unavailable text={resolved.because === 'offline' ? 'Not available offline' : 'Loading…'} />;
    }

    if (resolved.state === 'loading') {
        return <Unavailable text="Loading…" />;
    }

    if (media === 'photo') {
        return <Image source={resolved.source} style={styles.picture} />;
    }

    if (media === 'video') {
        return <VideoContent key={resolved.source.uri} source={resolved.source} />;
    }

    return <AudioContent key={resolved.source.uri} source={resolved.source} />;
}

const styles = StyleSheet.create({
    picture: {
        width: '100%',
        aspectRatio: 1,
        borderRadius: 3,
    },
    video: {
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.text,
    },
    videoPlay: {
        width: 48,
        height: 48,
    },
    unavailable: {
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#E8EEF7',
    },
    unavailableText: {
        color: colors.textMuted,
        fontSize: 13,
    },
    audio: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 6,
        paddingLeft: 8,
    },
    audioButton: {
        width: 24,
        height: 24,
    },
    audioTrack: {
        flex: 1,
        height: 3,
        borderRadius: 2,
        backgroundColor: '#BFC8D6',
        overflow: 'hidden',
    },
    audioProgress: {
        height: '100%',
        backgroundColor: '#344F7B',
    },
    audioTime: {
        minWidth: 32,
        color: colors.textMuted,
        fontSize: 12,
        textAlign: 'right',
    },
});
