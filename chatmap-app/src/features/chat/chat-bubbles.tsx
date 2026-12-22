import {useQuery} from '@tanstack/react-query';
import {useAudioPlayer, useAudioPlayerStatus} from 'expo-audio';
import {Image} from 'expo-image';
import {useVideoPlayer, VideoView} from 'expo-video';
import {useState, type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {colors} from '@/components/theme';
import {IconButton} from '@/components/ui';
import type {MediaKind} from '@/features/bot/conversation';
import {LocationTile} from '@/features/location/location-tile';
import {formatMoment} from '@/features/maps/maps';
import {getMediaSource, type HistoryPoint} from '@/lib/api';
import {useIsOnline} from '@/lib/connectivity';
import {mediaFile} from '@/lib/files';

import type {ChatItem, Mark, MediaSource} from './chat-view';

type PlayableSource = {uri: string; headers?: Record<string, string>};

const MEDIA_NAMES: Record<MediaKind, string> = {photo: 'photo', video: 'video', audio: 'audio'};
const NOT_AVAILABLE_OFFLINE = 'Not available offline';

function capitalized(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function sentLabel(subject: string, mark: Mark): string {
    if (mark.state === 'sent') return `${subject} sent`;
    if (mark.state === 'pending') return `${subject} waiting to be sent`;
    return `${subject} could not be saved`;
}

function MarkIcon({mark, subject}: {mark: Mark; subject: string}) {
    const icon =
        mark.state === 'sent'
            ? require('@/assets/icons/check2.svg')
            : mark.state === 'pending'
              ? require('@/assets/icons/clock.svg')
              : require('@/assets/icons/exclamation-circle.svg');

    return (
        <View accessible accessibilityLabel={sentLabel(subject, mark)}>
            <Image source={icon} tintColor={mark.state === 'failed' ? colors.danger : colors.textMuted} style={styles.markIcon} contentFit="contain" />
        </View>
    );
}

type UserBubbleProps = {
    at: number;
    children: ReactNode;
    mark?: Mark | null;
    subject?: string;
    notSaved?: boolean;
};

function UserBubble({at, children, mark = null, subject, notSaved = false}: UserBubbleProps) {
    return (
        <View style={styles.userBubble}>
            {children}
            {mark?.reason && <Text style={styles.reason}>{mark.reason}</Text>}
            <View style={styles.footerRow}>
                {notSaved && <Text style={styles.notSaved}>not saved</Text>}
                <Text style={styles.time}>{formatMoment(at)}</Text>
                {mark && subject && <MarkIcon mark={mark} subject={subject} />}
            </View>
        </View>
    );
}

function useServerSource(mediaServerId: string | null) {
    return useQuery({
        queryKey: ['media-source', mediaServerId],
        queryFn: () => getMediaSource(mediaServerId as string),
        enabled: mediaServerId !== null,
        networkMode: 'always',
        staleTime: Infinity,
    });
}

function PhotoView({source}: {source: PlayableSource}) {
    const online = useIsOnline();
    const [failed, setFailed] = useState(false);

    if (failed) {
        return <Text style={styles.mediaProblem}>{online ? 'Could not load the photo' : NOT_AVAILABLE_OFFLINE}</Text>;
    }
    return <Image source={source} style={styles.photo} contentFit="cover" onError={() => setFailed(true)} />;
}

function VideoPlayerView({source}: {source: PlayableSource}) {
    const player = useVideoPlayer(source);
    return <VideoView player={player} style={styles.video} nativeControls contentFit="contain" />;
}

function AudioPlayerView({source}: {source: PlayableSource}) {
    const player = useAudioPlayer(source);
    const status = useAudioPlayerStatus(player);
    const seconds = Math.round(status.duration || 0);

    return (
        <View style={styles.audioRow}>
            <IconButton
                source={status.playing ? require('@/assets/icons/pause-fill.svg') : require('@/assets/icons/play-fill.svg')}
                accessibilityLabel={status.playing ? 'Pause the audio' : 'Play the audio'}
                onPress={() => (status.playing ? player.pause() : player.play())}
            />
            <Text style={styles.audioTime}>
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </Text>
        </View>
    );
}

function PlayableMedia({media, source}: {media: MediaKind; source: PlayableSource}) {
    if (media === 'photo') return <PhotoView source={source} />;
    if (media === 'video') return <VideoPlayerView source={source} />;
    return <AudioPlayerView source={source} />;
}

function ServerMedia({media, mediaServerId}: {media: MediaKind; mediaServerId: string}) {
    const online = useIsOnline();
    const source = useServerSource(mediaServerId);

    if (!online && media !== 'photo') {
        return <Text style={styles.mediaProblem}>{NOT_AVAILABLE_OFFLINE}</Text>;
    }
    if (!source.data) {
        return null;
    }
    return <PlayableMedia media={media} source={source.data} />;
}

function MediaContent({media, source}: {media: MediaKind; source: MediaSource}) {
    if ('local' in source) {
        return <PlayableMedia media={media} source={{uri: mediaFile(source.local).uri}} />;
    }
    if ('server' in source) {
        return <ServerMedia media={media} mediaServerId={source.server} />;
    }
    return <Text style={styles.mediaProblem}>{capitalized(MEDIA_NAMES[media])} not available</Text>;
}

function OptionButtons({
    options,
    chosen,
    tappable,
    onChoose,
}: {
    options: string[];
    chosen: number | null;
    tappable: boolean;
    onChoose: (optionNumber: number) => void;
}) {
    return (
        <View style={styles.options}>
            {options.map((option, index) => {
                const optionNumber = index + 1;
                const isChosen = chosen === optionNumber;
                const label = `${optionNumber}. ${option}`;
                return (
                    <Pressable
                        key={optionNumber}
                        testID={`option-${optionNumber}`}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        accessibilityState={{disabled: !tappable, checked: isChosen}}
                        disabled={!tappable}
                        onPress={() => onChoose(optionNumber)}
                        style={[styles.option, !tappable && !isChosen && styles.optionOff]}>
                        <View style={[styles.radio, isChosen && styles.radioChosen]}>
                            {isChosen && <View style={styles.radioDot} />}
                        </View>
                        <Text style={styles.optionText}>{label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export type ChatBubbleActions = {
    onChooseOption: (questionId: string, optionNumber: number) => void;
    onChooseRecovery: (optionNumber: number) => void;
};

export function ChatBubble({item, actions}: {item: ChatItem; actions: ChatBubbleActions}) {
    switch (item.kind) {
        case 'user_text':
            return (
                <UserBubble at={item.at}>
                    <Text style={styles.text}>{item.text}</Text>
                </UserBubble>
            );
        case 'user_answer':
            return (
                <UserBubble at={item.at} mark={item.mark} subject="Answer">
                    <Text style={styles.text}>{item.text}</Text>
                </UserBubble>
            );
        case 'user_location':
            return (
                <UserBubble at={item.at} mark={item.mark} subject="Location" notSaved={item.notSaved}>
                    <LocationTile latitude={item.latitude} longitude={item.longitude} />
                </UserBubble>
            );
        case 'user_media':
            return item.notSaved ? (
                <UserBubble at={item.at}>
                    <Text style={styles.text}>{capitalized(MEDIA_NAMES[item.media])} · not saved</Text>
                </UserBubble>
            ) : (
                <UserBubble at={item.at} mark={item.mark} subject={`The ${MEDIA_NAMES[item.media]}`}>
                    <MediaContent media={item.media} source={item.source} />
                </UserBubble>
            );
        case 'bot_text':
            return (
                <View style={styles.botBubble}>
                    <Text style={styles.text}>{item.text}</Text>
                </View>
            );
        case 'bot_question':
            return (
                <View style={styles.botBubble}>
                    <Text style={styles.text}>{item.prompt}</Text>
                    <OptionButtons
                        options={item.options}
                        chosen={item.chosen}
                        tappable={item.tappable}
                        onChoose={(optionNumber) => actions.onChooseOption(item.questionId, optionNumber)}
                    />
                </View>
            );
        case 'bot_recovery':
            return (
                <View style={styles.botBubble}>
                    <Text style={styles.text}>{item.text}</Text>
                    <OptionButtons
                        options={item.options}
                        chosen={null}
                        tappable={item.tappable}
                        onChoose={actions.onChooseRecovery}
                    />
                </View>
            );
    }
}

function mediaKindOf(contentType: string): MediaKind {
    if (contentType.startsWith('video/')) return 'video';
    if (contentType.startsWith('audio/')) return 'audio';
    return 'photo';
}

export function HistoryPointBubble({point}: {point: HistoryPoint}) {
    const at = new Date(point.time).getTime();

    return (
        <View style={styles.historyGroup}>
            <UserBubble at={at}>
                <LocationTile latitude={point.latitude} longitude={point.longitude} />
            </UserBubble>
            {point.media && (
                <UserBubble at={at}>
                    <ServerMedia media={mediaKindOf(point.media.content_type)} mediaServerId={point.media.id} />
                </UserBubble>
            )}
            {point.survey_answers.map((answer, index) => (
                <View key={`${point.id}-${index}`} style={styles.historyAnswer}>
                    <View style={styles.botBubble}>
                        <Text style={styles.text}>{answer.question}</Text>
                        {answer.options && answer.options.length > 0 && (
                            <OptionButtons
                                options={answer.options}
                                chosen={answer.option_number ?? null}
                                tappable={false}
                                onChoose={() => undefined}
                            />
                        )}
                    </View>
                    {!(answer.options && answer.options.length > 0) && (
                        <UserBubble at={at}>
                            <Text style={styles.text}>{answer.answer}</Text>
                        </UserBubble>
                    )}
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    userBubble: {
        alignSelf: 'flex-end',
        maxWidth: '85%',
        marginVertical: 4,
        marginHorizontal: 12,
        padding: 8,
        borderRadius: 3,
        backgroundColor: colors.userBubble,
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.05)',
    },
    footerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 6,
        marginTop: 4,
    },
    botBubble: {
        alignSelf: 'flex-start',
        minWidth: 204,
        maxWidth: '85%',
        marginVertical: 4,
        marginHorizontal: 12,
        padding: 8,
        borderRadius: 3,
        backgroundColor: colors.botBubble,
    },
    text: {
        color: colors.text,
        fontSize: 14,
    },
    time: {
        color: colors.textMuted,
        fontSize: 12,
    },
    markIcon: {
        width: 14,
        height: 14,
    },
    reason: {
        marginTop: 4,
        color: colors.danger,
        fontSize: 12,
    },
    notSaved: {
        color: colors.warning,
        fontSize: 11,
    },
    photo: {
        width: 200,
        height: 200,
        borderRadius: 8,
    },
    video: {
        width: 220,
        height: 160,
        borderRadius: 8,
    },
    audioRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    audioTime: {
        color: colors.text,
        fontSize: 14,
    },
    mediaProblem: {
        color: colors.textMuted,
        fontSize: 14,
    },
    options: {
        marginTop: 4,
    },
    option: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 40,
        paddingVertical: 8,
    },
    optionOff: {
        opacity: 0.55,
    },
    radio: {
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1.5,
        borderColor: colors.textMuted,
        alignItems: 'center',
        justifyContent: 'center',
    },
    radioChosen: {
        borderColor: colors.accent,
    },
    radioDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: colors.accent,
    },
    optionText: {
        flex: 1,
        color: colors.text,
        fontSize: 14,
    },
    historyGroup: {
        marginVertical: 6,
    },
    historyAnswer: {
        marginVertical: 2,
    },
});
