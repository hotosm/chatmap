import type {
    HistoryPoint,
    Item,
    Mark,
    MediaSource,
    NoticeName,
    PartState,
    PointStatus,
    TimelineInput,
    TranscriptEntry,
} from './types';

const NONE: Mark = {state: 'none'};
const SENT: Mark = {state: 'sent'};
const NOT_SAVED: Mark = {state: 'not_saved'};

type Context = {
    input: TimelineInput;
    statusByPointId: Map<string, PointStatus>;
    deliveredServerIdByPointId: Map<string, string>;
    historyPointByServerId: Map<string, HistoryPoint>;
};

export function buildTimeline(input: TimelineInput): Item[] {
    const context = contextOf(input);

    return [
        ...noticeItems(input),
        ...historyItems(context),
        ...transcriptItems(context),
    ];
}

function contextOf(input: TimelineInput): Context {
    return {
        input,
        statusByPointId: new Map(input.points.map((status) => [status.point_id, status])),
        deliveredServerIdByPointId: new Map(input.deliveries.map((delivery) => [delivery.point_id, delivery.server_id])),
        historyPointByServerId: new Map(input.history.points.map((point) => [point.server_id, point])),
    };
}

function noticeItems(input: TimelineInput): Item[] {
    const notice = noticeOf(input);

    return notice === null ? [] : [{kind: 'notice', key: `notice:${notice}`, notice}];
}

function noticeOf(input: TimelineInput): NoticeName | null {
    const {history} = input;

    if (history.status === 'forbidden') {
        return 'no_access';
    }

    if (history.status === 'failed') {
        return 'history_failed';
    }

    if (!input.online && history.points.length === 0 && input.transcript.length === 0) {
        return 'history_offline';
    }

    if (history.status === 'loading_more') {
        return 'loading_more';
    }

    return history.has_more ? 'load_more' : null;
}

function markOf(state: PartState, pointId: string): Mark {
    switch (state.state) {
        case 'waiting':
        case 'sent':
            return state;
        case 'rejected':
            return {state: 'rejected', reason: state.reason, point_id: pointId, actions: ['dismiss']};
        case 'stuck':
            return {state: 'stuck', point_id: pointId, actions: ['retry', 'discard']};
    }
}

function locationMarkOf(context: Context, pointId: string | null): Mark {
    if (pointId === null) {
        return NOT_SAVED;
    }

    const status = context.statusByPointId.get(pointId);

    if (status !== undefined) {
        return markOf(status.location, pointId);
    }

    return context.deliveredServerIdByPointId.has(pointId) ? SENT : NONE;
}

function mediaMarkOf(context: Context, pointId: string | null): Mark {
    if (pointId === null) {
        return NOT_SAVED;
    }

    const status = context.statusByPointId.get(pointId);

    if (status !== undefined) {
        if (status.location.state === 'rejected' || status.media === null) {
            return NONE;
        }

        return markOf(status.media.state, pointId);
    }

    return context.deliveredServerIdByPointId.has(pointId) ? SENT : NONE;
}

function answerMarkOf(context: Context, entry: Extract<TranscriptEntry, {kind: 'answer'}>): Mark {
    if (entry.cancelled) {
        return NONE;
    }

    const status = context.statusByPointId.get(entry.point_id);

    if (status !== undefined) {
        const answer = status.answers.find((candidate) => candidate.question_id === entry.question_id);

        if (status.location.state === 'rejected' || answer === undefined) {
            return NONE;
        }

        return markOf(answer.state, entry.point_id);
    }

    return context.deliveredServerIdByPointId.has(entry.point_id) ? SENT : NONE;
}

function unavailableBecause(online: boolean): MediaSource {
    return {from: 'unavailable', because: online ? 'not_loaded' : 'offline'};
}

function mediaSourceOf(context: Context, entry: Extract<TranscriptEntry, {kind: 'media'}>): MediaSource {
    const pointId = entry.point_id;
    const status = pointId === null ? undefined : context.statusByPointId.get(pointId);

    if (status?.media) {
        return {from: 'file', file: status.media.file};
    }

    const serverId = pointId === null ? undefined : context.deliveredServerIdByPointId.get(pointId);

    if (serverId !== undefined) {
        const media = context.historyPointByServerId.get(serverId)?.media;

        return media && context.input.online
            ? {from: 'server', media_id: media.id}
            : unavailableBecause(context.input.online);
    }

    return entry.file === null ? unavailableBecause(context.input.online) : {from: 'file', file: entry.file};
}

function questionKey(pointId: string, questionId: string): string {
    return `${pointId}\u0000${questionId}`;
}

function chosenOptionByEntryId(transcript: TranscriptEntry[]): Map<number, number> {
    const chosen = new Map<number, number>();
    const lastQuestionEntryId = new Map<string, number>();
    let lastRecoveryEntryId: number | null = null;

    for (const entry of transcript) {
        if (entry.sender === 'bot' && entry.kind === 'question') {
            lastQuestionEntryId.set(questionKey(entry.point_id, entry.question_id), entry.id);
        } else if (entry.sender === 'bot' && entry.kind === 'recovery') {
            lastRecoveryEntryId = entry.id;
        } else if (entry.kind === 'answer' && entry.option_number !== null) {
            const questionEntryId = lastQuestionEntryId.get(questionKey(entry.point_id, entry.question_id));

            if (questionEntryId !== undefined) {
                chosen.set(questionEntryId, entry.option_number);
            }
        } else if (entry.kind === 'recovery_choice' && lastRecoveryEntryId !== null) {
            chosen.set(lastRecoveryEntryId, entry.option_number);
        }
    }

    return chosen;
}

function lastChoiceEntryId(transcript: TranscriptEntry[]): number | null {
    for (let index = transcript.length - 1; index >= 0; index -= 1) {
        const entry = transcript[index];

        if (entry.sender === 'bot' && (entry.kind === 'question' || entry.kind === 'recovery')) {
            return entry.id;
        }
    }

    return null;
}

function transcriptItems(context: Context): Item[] {
    const {transcript, options_are_tappable: optionsAreTappable} = context.input;
    const chosen = chosenOptionByEntryId(transcript);
    const lastChoiceId = lastChoiceEntryId(transcript);

    const tappable = (entryId: number, options: string[]): boolean =>
        optionsAreTappable && entryId === lastChoiceId && options.length > 0 && !chosen.has(entryId);

    return transcript.map((entry): Item => {
        const key = `entry:${entry.id}`;

        if (entry.sender === 'bot') {
            switch (entry.kind) {
                case 'text':
                    return {kind: 'bot_text', key, text: entry.text};
                case 'question':
                    return {
                        kind: 'bot_question',
                        key,
                        question_id: entry.question_id,
                        prompt: entry.prompt,
                        options: entry.options,
                        chosen_option_number: chosen.get(entry.id) ?? null,
                        tappable: tappable(entry.id, entry.options),
                    };
                case 'recovery':
                    return {
                        kind: 'bot_recovery',
                        key,
                        text: entry.text,
                        options: entry.options,
                        chosen_option_number: chosen.get(entry.id) ?? null,
                        tappable: tappable(entry.id, entry.options),
                    };
            }
        }

        switch (entry.kind) {
            case 'text':
            case 'recovery_choice':
                return {kind: 'user_text', key, time: entry.time, text: entry.text};
            case 'location':
                return {
                    kind: 'user_location',
                    key,
                    time: entry.time,
                    latitude: entry.latitude,
                    longitude: entry.longitude,
                    mark: locationMarkOf(context, entry.point_id),
                };
            case 'media':
                return {
                    kind: 'user_media',
                    key,
                    time: entry.time,
                    media_kind: entry.media_kind,
                    source: mediaSourceOf(context, entry),
                    mark: mediaMarkOf(context, entry.point_id),
                };
            case 'answer':
                return {kind: 'user_answer', key, time: entry.time, text: entry.text, mark: answerMarkOf(context, entry)};
        }
    });
}

function chosenOptionOfHistoryAnswer(answer: HistoryPoint['answers'][number]): number | null {
    const options = answer.options ?? [];

    if (answer.option_number !== null && options[answer.option_number - 1] === answer.answer) {
        return answer.option_number;
    }

    const index = options.indexOf(answer.answer);

    return index === -1 ? null : index + 1;
}

function isOnThePhone(context: Context, point: HistoryPoint): boolean {
    const {points, deliveries} = context.input;

    return (
        points.some((status) => status.server_id === point.server_id) ||
        deliveries.some((delivery) => delivery.server_id === point.server_id)
    );
}

function historyPointItems(point: HistoryPoint, online: boolean): Item[] {
    const prefix = `history:${point.server_id}`;
    const items: Item[] = [
        {
            kind: 'user_location',
            key: `${prefix}:location`,
            time: point.time,
            latitude: point.latitude,
            longitude: point.longitude,
            mark: SENT,
        },
    ];

    if (point.media !== null) {
        items.push({
            kind: 'user_media',
            key: `${prefix}:media`,
            time: point.time,
            media_kind: point.media.kind,
            source: online ? {from: 'server', media_id: point.media.id} : {from: 'unavailable', because: 'offline'},
            mark: SENT,
        });
    }

    point.answers.forEach((answer, index) => {
        items.push(
            {
                kind: 'bot_question',
                key: `${prefix}:question:${index}`,
                question_id: `${point.server_id}:${index}`,
                prompt: answer.question,
                options: answer.options ?? [],
                chosen_option_number: chosenOptionOfHistoryAnswer(answer),
                tappable: false,
            },
            {
                kind: 'user_answer',
                key: `${prefix}:answer:${index}`,
                time: point.time,
                text: answer.option_number === null ? answer.answer : `${answer.option_number}. ${answer.answer}`,
                mark: SENT,
            },
        );
    });

    return items;
}

function historyItems(context: Context): Item[] {
    return context.input.history.points
        .filter((point) => !isOnThePhone(context, point))
        .sort((first, second) => first.time - second.time)
        .flatMap((point) => historyPointItems(point, context.input.online));
}
