import {apiFetch, withTimeout} from '../api/client';
import {getSecret} from './secret';

const HISTORY_TIMEOUT_MS = 15000;

export type HistoryMedia = {
    id: string;
    contentType: string;
    size: number;
    capturedAt: string | null;
};

export type HistoryAnswer = {
    question: string;
    answer: string;
    // When the user answered, as their phone said; null for an answer stored without it
    answeredAt: string | null;
    // Which option of a single choice question was chosen, counting from 1; null for free text
    optionNumber: number | null;
    // The options the user saw with that question; null for free text and for answers stored without them
    options: string[] | null;
};

export type HistoryPoint = {
    id: string;
    time: string;
    latitude: number;
    longitude: number;
    message: string | null;
    media: HistoryMedia | null;
    // In no particular order: each answer comes with its question
    surveyAnswers: HistoryAnswer[];
};

export type HistoryPage = {
    points: HistoryPoint[];
    next: string | null;
};

export type HistoryResult =
    | {status: 'ok'; page: HistoryPage}
    | {status: 'forbidden'};

type HistoryResponse = {
    points: {
        id: string;
        time: string;
        latitude: number;
        longitude: number;
        message: string | null;
        media: {id: string; content_type: string; size: number; captured_at: string | null} | null;
        // Missing from a server without surveys
        survey_answers?: {
            question: string;
            answer: string;
            answered_at?: string | null;
            option_number?: number | null;
            options?: string[] | null;
        }[];
    }[];
    next: string | null;
};

export async function fetchHistory(mapId: string, cursor: string | null): Promise<HistoryResult> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const authorization = `Contributor ${await getSecret()}`;

    const response = await withTimeout(HISTORY_TIMEOUT_MS, (signal) =>
        apiFetch(`/v2/maps/${encodeURIComponent(mapId)}/points${query}`, {
            headers: {Authorization: authorization},
            signal,
        }),
    );

    if (response.status === 403) {
        return {status: 'forbidden'};
    }

    if (!response.ok) {
        throw new Error(`Unexpected response listing points (${response.status})`);
    }

    const body: HistoryResponse = await response.json();

    return {
        status: 'ok',
        page: {
            points: body.points.map((point) => ({
                id: point.id,
                time: point.time,
                latitude: point.latitude,
                longitude: point.longitude,
                message: point.message,
                media: point.media
                    ? {
                        id: point.media.id,
                        contentType: point.media.content_type,
                        size: point.media.size,
                        capturedAt: point.media.captured_at,
                    }
                    : null,
                surveyAnswers: (point.survey_answers ?? []).map((answer) => ({
                    question: answer.question,
                    answer: answer.answer,
                    answeredAt: answer.answered_at ?? null,
                    optionNumber: answer.option_number ?? null,
                    options: answer.options ?? null,
                })),
            })),
            next: body.next,
        },
    };
}
