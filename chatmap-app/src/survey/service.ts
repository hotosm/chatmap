import {emitQueueChanged} from '../queue/events';
import {getItem} from '../queue/store';
import {getDatabase} from '../storage/database';
import {requestSync} from '../sync';
import {nextQuestion, type SurveyQuestion} from './model';
import {addAnswer, finishSurvey} from './store';

export async function answerQuestion(
    itemId: number,
    question: SurveyQuestion,
    answer: string,
    optionNumber: number | null = null,
): Promise<void> {
    const db = await getDatabase();
    const answeredAt = new Date().toISOString();

    await db.withExclusiveTransactionAsync(async (txn) => {
        await addAnswer(txn, itemId, question, answer, answeredAt, optionNumber);

        const item = await getItem(txn, itemId);

        if (item?.survey && nextQuestion(item.survey, item.answers) === null) {
            await finishSurvey(txn, itemId);
        }
    });

    emitQueueChanged();
    requestSync();
}
