import {useEffect, useState} from 'react';

import type {Entry} from '../components/map/PointEntry';
import {API_URL} from '../config';
import type {HistoryAnswer} from '../contributor/history';
import {getSecret} from '../contributor/secret';
import {kindOfContentType, kindOfUri} from '../queue/media';
import type {QueueItem} from '../queue/store';
import {nextQuestion, optionsOf} from '../survey/model';
import {useHistory} from './useHistory';
import {useQueue} from './useQueue';

// Delivered items that already left the queue, by point id, so the screen can keep showing them
// until the history brings them back from the server
type Held = Map<string, QueueItem>;

function useAuthorization(): Record<string, string> | null {
    const [headers, setHeaders] = useState<Record<string, string> | null>(null);

    useEffect(() => {
        getSecret()
            .then((secret) => setHeaders({Authorization: `Contributor ${secret}`}))
            .catch((error) => console.warn('Reading the contributor secret failed', error));
    }, []);

    return headers;
}

function isDelivered(item: QueueItem): boolean {
    return item.pointState === 'created'
        && (item.mediaState === null || item.mediaState === 'uploaded')
        && item.step === 'done'
        && item.answers.every((answer) => answer.state === 'uploaded');
}

function isInProgress(item: QueueItem): boolean {
    return item.step !== 'done';
}

function holdDelivered(held: Held, previous: QueueItem[], current: QueueItem[]): Held {
    const remaining = new Set(current.map((item) => item.id));
    const left = previous.filter((item) => !remaining.has(item.id) && item.pointId !== null && isDelivered(item));

    if (left.length === 0) {
        return held;
    }

    const next = new Map(held);

    for (const item of left) {
        next.set(item.pointId as string, item);
    }

    return next;
}

// Which of its questions a point is at, as "1 of 3", from the ones it kept when its location was shared
function progressOf(item: QueueItem, questionId: string): string | null {
    const questions = item.survey ?? [];
    const index = questions.findIndex((question) => question.id === questionId);

    return index === -1 ? null : `${index + 1} of ${questions.length}`;
}

// The answers of a point from the server, in the order they were given when every one says when, as the
// server keeps them in an order of its own; otherwise as it gave them
function inGivenOrder(answers: HistoryAnswer[]): HistoryAnswer[] {
    if (answers.some((answer) => answer.answeredAt === null)) {
        return answers;
    }

    return [...answers].sort((a, b) => Date.parse(a.answeredAt as string) - Date.parse(b.answeredAt as string));
}

function queueEntry(item: QueueItem): Entry {
    const pending = item.step === 'answering' && item.survey ? nextQuestion(item.survey, item.answers) : null;

    return {
        key: `queue:${item.id}`,
        time: Date.parse(item.capturedAt),
        latitude: item.latitude,
        longitude: item.longitude,
        point: item.pointState,
        media: item.mediaUri
            ? {
                kind: kindOfUri(item.mediaUri),
                source: {uri: item.mediaUri},
                time: item.mediaCapturedAt ? Date.parse(item.mediaCapturedAt) : null,
                state: item.mediaState ?? 'waiting',
            }
            : null,
        rejection: item.rejection,
        queueId: item.id,
        answers: item.answers.map((answer) => ({
            key: `answer:${answer.id}`,
            question: answer.question,
            progress: progressOf(item, answer.questionId),
            answer: answer.answer,
            optionNumber: answer.optionNumber,
            options: optionsOf(item.survey, answer.questionId),
            time: answer.answeredAt ? Date.parse(answer.answeredAt) : null,
            state: answer.state,
            rejection: answer.rejection,
        })),
        question: pending
            ? {
                text: pending.prompt,
                progress: progressOf(item, pending.id),
                options: pending.kind === 'single_choice' ? pending.options : null,
            }
            : null,
    };
}

export function useEntries(mapId: string) {
    const queued = useQueue(mapId);
    const history = useHistory(mapId);
    const headers = useAuthorization();
    const [previousQueue, setPreviousQueue] = useState(queued);
    const [held, setHeld] = useState<Held>(() => new Map());

    if (queued !== previousQueue) {
        setPreviousQueue(queued);
        setHeld(holdDelivered(held, previousQueue, queued));
    }

    const queuedPointIds = new Set(queued.flatMap((item) => (item.pointId ? [item.pointId] : [])));

    const fromServer: Entry[] = headers
        ? history.points
            .filter((point) => !queuedPointIds.has(point.id))
            .map((point) => ({
                // Same key as while it was queued, so the bubble updates in place instead of remounting
                key: held.has(point.id) ? `queue:${held.get(point.id)?.id}` : `server:${point.id}`,
                time: Date.parse(point.time),
                latitude: point.latitude,
                longitude: point.longitude,
                point: 'created',
                media: point.media
                    ? {
                        kind: kindOfContentType(point.media.contentType),
                        source: {uri: `${API_URL}/v2/media/${encodeURIComponent(point.media.id)}`, headers},
                        time: point.media.capturedAt ? Date.parse(point.media.capturedAt) : null,
                        state: 'uploaded',
                    }
                    : null,
                rejection: null,
                queueId: null,
                answers: inGivenOrder(point.surveyAnswers).map((answer, index, given) => ({
                    key: `server:${point.id}:${index}`,
                    question: answer.question,
                    // The server keeps no list of the questions of a point, so its answers stand for it: how
                    // many there are, and the place of each among them. A survey left half answered counts
                    // only the answers that were saved
                    progress: `${index + 1} of ${given.length}`,
                    answer: answer.answer,
                    optionNumber: answer.optionNumber,
                    options: answer.options,
                    time: answer.answeredAt ? Date.parse(answer.answeredAt) : null,
                    state: 'uploaded' as const,
                    rejection: null,
                })),
                question: null,
            }))
        : [];

    const shownFromServer = new Set(fromServer.map((entry) => entry.key));

    const fromHeld: Entry[] = [...held.values()]
        .map((item) => ({...queueEntry(item), queueId: null}))
        .filter((entry) => !shownFromServer.has(entry.key));

    const entries = [...fromServer, ...fromHeld, ...queued.map(queueEntry)].sort((a, b) => a.time - b.time);

    // Another point of the map can't be mapped until the one in progress is done, so there is one at most
    const inProgress = queued.filter(isInProgress).at(-1) ?? null;

    return {
        entries,
        inProgress,
        hasOlder: history.hasOlder,
        status: history.status,
        loadingOlder: history.loadingOlder,
        loadOlder: history.loadOlder,
        reload: history.reload,
        online: history.online,
    };
}
