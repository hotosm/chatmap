import {apiFetch, withTimeout} from '../api/client';
import type {Answer} from '../survey/model';
import type {AnswerOutcome} from '../sync/outcomes';
import {getSecret} from './secret';

const ANSWER_TIMEOUT_MS = 20000;

export async function uploadAnswer(
    pointId: string,
    answer: Answer,
    options: string[] | null,
): Promise<AnswerOutcome> {
    const authorization = `Contributor ${await getSecret()}`;

    const response = await withTimeout(ANSWER_TIMEOUT_MS, (signal) =>
        apiFetch(`/v2/points/${encodeURIComponent(pointId)}/survey-answers`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Authorization: authorization},
            body: JSON.stringify({
                question_id: answer.questionId,
                question: answer.question,
                answer: answer.answer,
                // The API takes it as optional
                ...(answer.answeredAt === null ? {} : {answered_at: answer.answeredAt}),
                ...(answer.optionNumber === null ? {} : {option_number: answer.optionNumber}),
                ...(options === null ? {} : {options}),
            }),
            signal,
        }),
    );

    if (response.status === 201) {
        return {status: 'uploaded'};
    }

    // The bot of the map was turned off or no longer works on the app
    if (response.status === 409) {
        return {status: 'closed'};
    }

    if (response.status === 403 || response.status === 422) {
        return {status: 'rejected', reason: String(response.status)};
    }

    return {status: 'retry'};
}
