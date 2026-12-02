import {Fragment, useEffect, useState} from 'react';
import {useAudioPlayer, useAudioPlayerStatus} from 'expo-audio';
import {Image, type ImageSource} from 'expo-image';
import {useVideoPlayer, VideoView} from 'expo-video';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {MediaKind} from '../../queue/media';
import type {MediaState, PointState} from '../../queue/store';
import {SURVEY_CLOSED, type AnswerState} from '../../survey/model';
import {formatDuration} from '../duration';

export type EntrySource = {
    uri: string;
    headers?: Record<string, string>;
};

export type EntryMedia = {
    kind: MediaKind;
    source: EntrySource;
    time: number | null;
    state: MediaState;
};

export type EntryQuestion = {
    text: string;
    // Which question it is, as "1 of 3"; null when the point no longer has its questions
    progress: string | null;
    // What a single choice question waiting for its answer offers; null for any other
    options: string[] | null;
};

export type EntryAnswer = {
    key: string;
    question: string;
    progress: string | null;
    answer: string;
    // The position of the chosen option, shown before it; null for free text and for answers stored without it
    optionNumber: number | null;
    // The options the question offered when it was answered, to keep listing them; null for free text
    options: string[] | null;
    time: number | null;
    state: AnswerState;
    rejection: string | null;
};

export type Entry = {
    key: string;
    time: number;
    latitude: number;
    longitude: number;
    point: PointState;
    media: EntryMedia | null;
    rejection: string | null;
    queueId: number | null;
    answers: EntryAnswer[];
    // The question the survey of the point is waiting an answer for
    question: EntryQuestion | null;
};

const tileHeaders = process.env.EXPO_OS === 'web' ? undefined : {'User-Agent': 'chatmap-app/1.0.0'};

const icons = {
    play: require('@/assets/icons/play-fill.svg'),
    pause: require('@/assets/icons/pause-fill.svg'),
    // The marks of a message are quiet, as in a chat: gray, and red only for a failure. Their color is
    // written in the SVG, because tintColor does not recolor these icons on Android
    clock: require('@/assets/icons/clock.svg'),
    check: require('@/assets/icons/check2.svg'),
    alert: require('@/assets/icons/exclamation-circle.svg'),
};

const CAPTURE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
};

const getTileURL = (lon: number, lat: number) => {
    const zoom = 18;
    const latTile = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, zoom));
    const lonTile = Math.floor((lon + 180) / 360 * Math.pow(2, zoom));
    return `https://tile.openstreetmap.org/${zoom}/${lonTile}/${latTile}.png`;
};

const POINT_REASONS: Record<string, string> = {
    '403': 'You can no longer contribute to this map.',
    '404': 'This map no longer exists.',
    '422': 'The server rejected this point.',
};

const MEDIA_REASONS: Record<string, (kind: MediaKind) => string> = {
    '403': (kind) => `This ${kind} could not be attached to its point.`,
    '415': () => 'This file type is not supported.',
    '422': (kind) => `The server rejected this ${kind}.`,
    'missing-file': (kind) => `The ${kind} is no longer on this device.`,
    invalid: (kind) => `This ${kind} could not be sent.`,
};

const ANSWER_REASONS: Record<string, string> = {
    '403': 'This answer could not be saved on its point.',
    '422': 'The server rejected this answer.',
    [SURVEY_CLOSED]: 'The survey for this map was turned off. You can keep mapping.',
};

function CaptureTime({time}: {time: number}) {
    return <Text style={styles.time}>{new Date(time).toLocaleString(undefined, CAPTURE_TIME_FORMAT)}</Text>;
}

function Mark({icon, label}: {icon: ImageSource; label: string}) {
    return (
        <View accessible accessibilityLabel={label}>
            <Image source={icon} contentFit="contain" style={styles.mark}/>
        </View>
    );
}

function PointMark({state}: {state: PointState}) {
    switch (state) {
        case 'unconfirmed':
            return <Mark icon={icons.clock} label="Sending"/>;
        case 'created':
            return <Mark icon={icons.check} label="Sent"/>;
        case 'rejected':
            return <Mark icon={icons.alert} label="Rejected"/>;
    }
}

function MediaMark({state}: {state: MediaState}) {
    switch (state) {
        case 'waiting':
            return <Mark icon={icons.clock} label="Media sending"/>;
        case 'uploaded':
            return <Mark icon={icons.check} label="Media sent"/>;
        case 'rejected':
            return <Mark icon={icons.alert} label="Media rejected"/>;
    }
}

function AnswerMark({state}: {state: AnswerState}) {
    switch (state) {
        case 'waiting':
            return <Mark icon={icons.clock} label="Answer sending"/>;
        case 'uploaded':
            return <Mark icon={icons.check} label="Answer sent"/>;
        case 'rejected':
            return <Mark icon={icons.alert} label="Answer not saved"/>;
    }
}

// Which of the options the answer chose, counting from 0; null when it can't tell. The number is taken
// only if it points at the text that was answered, as the owner may have changed the question since
function chosenOption(answer: EntryAnswer): number | null {
    const options = answer.options ?? [];
    const byNumber = answer.optionNumber === null ? -1 : answer.optionNumber - 1;
    const index = options[byNumber] === answer.answer ? byNumber : options.indexOf(answer.answer);

    return index === -1 ? null : index;
}

// The messages of the app go on the left, like those of the other side of a chat. A single choice
// question lists its options, numbered as the bot numbers them on WhatsApp. While it waits, tapping one
// answers it (onChoose); once answered the list stays, with the option chosen marked, and can't be tapped
function QuestionMessage({text, progress, options, chosen, onChoose}: {
    text: string;
    progress: string | null;
    options?: string[] | null;
    chosen?: number | null;
    onChoose?: (index: number) => void;
}) {
    const answered = onChoose === undefined;

    return (
        <View style={styles.question}>
            <Text style={styles.questionLabel}>{progress ? `Survey · ${progress}` : 'Survey'}</Text>
            <Text style={styles.text}>{text}</Text>
            {options && options.length > 0 && (
                <View style={styles.options}>
                    {options.map((option, index) => (
                        <Pressable
                            key={index}
                            disabled={answered}
                            accessibilityRole="radio"
                            accessibilityLabel={`${index + 1}. ${option}`}
                            accessibilityState={{checked: chosen === index, disabled: answered}}
                            onPress={() => onChoose?.(index)}
                            style={[styles.option, answered && chosen !== index && styles.optionNotChosen]}
                        >
                            <View style={[styles.radio, chosen === index && styles.radioChosen]}>
                                {chosen === index && <View style={styles.radioDot}/>}
                            </View>
                            <Text style={[styles.text, styles.optionText]}>{`${index + 1}. ${option}`}</Text>
                        </Pressable>
                    ))}
                </View>
            )}
        </View>
    );
}

function AnswerMessage({answer, pointRejected}: {answer: EntryAnswer; pointRejected: boolean}) {
    return (
        <View style={styles.sent}>
            <View style={[styles.message, styles.answer]}>
                <Text style={styles.text}>
                    {answer.optionNumber === null ? answer.answer : `${answer.optionNumber}. ${answer.answer}`}
                </Text>
                {(answer.time !== null || !pointRejected) && (
                    <View style={styles.markRow}>
                        {answer.time !== null && <CaptureTime time={answer.time}/>}
                        {!pointRejected && <AnswerMark state={answer.state}/>}
                    </View>
                )}
            </View>
            {answer.state === 'rejected' && (
                <Text style={[styles.rejection, styles.rejectionText]}>
                    {ANSWER_REASONS[answer.rejection ?? ''] ?? 'This answer was not saved.'}
                </Text>
            )}
        </View>
    );
}

function LocationMessage({entry}: {entry: Entry}) {
    return (
        <View style={styles.message}>
            <Image
                source={{uri: getTileURL(entry.longitude, entry.latitude), headers: tileHeaders}}
                style={styles.messageImage}
            />
            <View style={styles.locationPin}>
                <View style={styles.locationPinHead}/>
                <View style={styles.locationPinStem}/>
            </View>
            <View style={styles.markRow}>
                <CaptureTime time={entry.time}/>
                <PointMark state={entry.point}/>
            </View>
        </View>
    );
}

function VideoPlayback({source}: {source: EntrySource}) {
    const player = useVideoPlayer(source, (player) => player.play());

    return <VideoView player={player} nativeControls contentFit="contain" style={[styles.messageImage, styles.video]}/>;
}

function VideoContent({source}: {source: EntrySource}) {
    const [started, setStarted] = useState(false);

    if (started) {
        return <VideoPlayback source={source}/>;
    }

    return (
        <Pressable
            accessibilityLabel="Play video"
            onPress={() => setStarted(true)}
            style={[styles.messageImage, styles.video]}
        >
            <Image source={icons.play} tintColor="#fff" style={styles.videoPlay}/>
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
                <Image source={playing ? icons.pause : icons.play} tintColor="#2C3038" style={styles.audioButton}/>
            </Pressable>
            <View style={styles.audioTrack}>
                <View style={[styles.audioProgress, {width: `${Math.min(progress, 1) * 100}%`}]}/>
            </View>
            <Text style={styles.audioTime}>{label}</Text>
        </View>
    );
}

function AudioPlayback({source}: {source: EntrySource}) {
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

function AudioContent({source}: {source: EntrySource}) {
    const [started, setStarted] = useState(false);

    if (started) {
        return <AudioPlayback source={source}/>;
    }

    return <AudioControls playing={false} progress={0} label="Audio" onPress={() => setStarted(true)}/>;
}

function MediaMessage({media, pointRejected}: {media: EntryMedia; pointRejected: boolean}) {
    return (
        <View style={styles.message}>
            {media.kind === 'photo' && <Image source={media.source} style={styles.messageImage}/>}
            {/* Keyed by source: when it switches from the local file to the server, the player starts over idle */}
            {media.kind === 'video' && <VideoContent key={media.source.uri} source={media.source}/>}
            {media.kind === 'audio' && <AudioContent key={media.source.uri} source={media.source}/>}
            {(media.time !== null || !pointRejected) && (
                <View style={styles.markRow}>
                    {media.time !== null && <CaptureTime time={media.time}/>}
                    {!pointRejected && <MediaMark state={media.state}/>}
                </View>
            )}
        </View>
    );
}

function rejectionText(entry: Entry): string | null {
    if (entry.point === 'rejected') {
        return POINT_REASONS[entry.rejection ?? ''] ?? 'This point was rejected.';
    }

    if (entry.media?.state === 'rejected') {
        const reason = MEDIA_REASONS[entry.rejection ?? ''];

        return reason ? reason(entry.media.kind) : `This ${entry.media.kind} was rejected.`;
    }

    return null;
}

export function PointEntry({entry, onDismiss, onChoose}: {
    entry: Entry;
    onDismiss: (queueId: number) => void;
    // Answers the question of the point with the option in that position, counting from 0
    onChoose: (index: number) => void;
}) {
    const reason = rejectionText(entry);
    const pointRejected = entry.point === 'rejected';
    // A point with an answer not saved stays until the user dismisses it, as a rejected point does
    const dismissable = entry.queueId !== null && (reason !== null || entry.answers.some((a) => a.state === 'rejected'));

    return (
        <View style={styles.entry}>
            <LocationMessage entry={entry}/>
            {entry.media && <MediaMessage media={entry.media} pointRejected={pointRejected}/>}
            {entry.answers.map((answer) => (
                <Fragment key={answer.key}>
                    <QuestionMessage
                        text={answer.question}
                        progress={answer.progress}
                        options={answer.options}
                        chosen={chosenOption(answer)}
                    />
                    <AnswerMessage answer={answer} pointRejected={pointRejected}/>
                </Fragment>
            ))}
            {entry.question && (
                <QuestionMessage
                    text={entry.question.text}
                    progress={entry.question.progress}
                    options={entry.question.options}
                    onChoose={onChoose}
                />
            )}
            {(reason || dismissable) && (
                <View style={styles.rejection}>
                    {reason && <Text style={styles.rejectionText}>{reason}</Text>}
                    {dismissable && (
                        <Pressable onPress={() => onDismiss(entry.queueId as number)}>
                            <Text style={styles.dismiss}>Dismiss</Text>
                        </Pressable>
                    )}
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    // What the user sends goes on the right; the questions of the app override this to the left
    entry: {
        gap: 14,
        alignItems: 'flex-end',
    },
    // An answer with the reason it was not saved under it
    sent: {
        gap: 4,
    },
    message: {
        width: 204,
        paddingTop: 4,
        paddingRight: 4,
        backgroundColor: '#fff',
        borderRadius: 3,
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.05)',
    },
    messageImage: {
        width: '100%',
        aspectRatio: 1,
        borderRadius: 3,
    },
    video: {
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#2C3038',
    },
    videoPlay: {
        width: 48,
        height: 48,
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
        color: '#71829E',
        fontSize: 12,
        textAlign: 'right',
    },
    locationPin: {
        position: 'absolute',
        top: 84,
        left: 88,
    },
    locationPinHead: {
        width: 20,
        height: 20,
        borderRadius: 10,
        backgroundColor: '#F34D47',
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.1)',
    },
    locationPinStem: {
        width: 2,
        height: 10,
        marginLeft: 9,
        backgroundColor: '#F34D47',
        boxShadow: '1px 1px 0px rgba(0, 0, 0, 0.1)',
    },
    markRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 6,
        paddingVertical: 2,
    },
    time: {
        color: '#71829E',
        fontSize: 12,
    },
    mark: {
        width: 14,
        height: 14,
    },
    // As wide as the question needs, from a message to a bit more, so a list of options does not squeeze
    question: {
        alignSelf: 'flex-start',
        minWidth: 204,
        maxWidth: 280,
        gap: 2,
        paddingVertical: 6,
        paddingHorizontal: 8,
        backgroundColor: '#E8EEF7',
        borderRadius: 3,
    },
    questionLabel: {
        color: '#71829E',
        fontSize: 12,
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
    optionText: {
        flex: 1,
    },
    // The options an answered question did not take stay readable, but quiet
    optionNotChosen: {
        opacity: 0.55,
    },
    // The circle of an option, as in a poll of WhatsApp: empty, or with a dot inside once chosen
    radio: {
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1.5,
        borderColor: '#71829E',
        alignItems: 'center',
        justifyContent: 'center',
    },
    radioChosen: {
        borderColor: '#344F7B',
    },
    radioDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#344F7B',
    },
    answer: {
        paddingTop: 6,
        paddingLeft: 8,
    },
    text: {
        color: '#2C3038',
        fontSize: 14,
    },
    rejection: {
        width: 204,
        gap: 4,
    },
    rejectionText: {
        color: '#B00020',
        fontSize: 13,
    },
    dismiss: {
        color: '#2C3038',
        fontSize: 13,
        fontWeight: '600',
    },
});
