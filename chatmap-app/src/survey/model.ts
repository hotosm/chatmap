export type QuestionKind = 'single_choice' | 'free_text';

export type SurveyQuestion = {
    id: string;
    kind: QuestionKind;
    prompt: string;
    options: string[];
};

export type AnswerState = 'waiting' | 'uploaded' | 'rejected';

export type Answer = {
    id: number;
    queueId: number;
    questionId: string;
    question: string;
    answer: string;
    // When the user answered, as the phone's clock says; the app always sets it
    answeredAt: string | null;
    // The position of the chosen option in the list the user saw, counting from 1; null for free text
    optionNumber: number | null;
    state: AnswerState;
    rejection: string | null;
};

// Why an answer was not saved when the bot of its map was turned off or no longer works on the app
export const SURVEY_CLOSED = 'survey-closed';

export function parseSurvey(json: string): SurveyQuestion[] {
    try {
        return JSON.parse(json) as SurveyQuestion[];
    } catch {
        return [];
    }
}

// The options of a single choice question as a point kept them; null for free text, or for a question
// the point no longer has
export function optionsOf(survey: SurveyQuestion[] | null, questionId: string): string[] | null {
    const question = survey?.find((candidate) => candidate.id === questionId);

    return question?.kind === 'single_choice' ? question.options : null;
}

// The first question of a point not answered yet, in the order they are asked
export function nextQuestion(questions: SurveyQuestion[], answers: Answer[]): SurveyQuestion | null {
    const answered = new Set(answers.map((answer) => answer.questionId));

    return questions.find((question) => !answered.has(question.id)) ?? null;
}
