export type StepName = 'idle' | 'waiting_location' | 'waiting_media' | 'waiting_answer' | 'waiting_recovery';

export type MediaKind = 'photo' | 'video' | 'audio';

export type Bubble = 'plain' | 'not_saved' | 'none';

export type Action = 'text' | 'location' | 'media' | 'skip_media' | 'options';

export type Question = {
    id: string;
    kind: 'single_choice' | 'free_text';
    prompt: string;
    error_message: string;
    options: string[];
};

export type Bot = {
    start: string;
    location: {prompt: string; error_message: string};
    media: {prompt: string; error_message: string};
    end: string;
    max_attempts: {
        max_attempts_quantity: number;
        notify_message: string;
        to_restart: string;
        to_cancel: string;
    };
    survey_questions: Question[];
};

export type ConversationInput =
    | {type: 'text'; text: string}
    | {type: 'location'; point_id: string}
    | {type: 'media'; media: MediaKind}
    | {type: 'choose_option'; question_id: string; option_number: number}
    | {type: 'choose_recovery_option'; option_number: number}
    | {type: 'skip_media'};

export type BotMessage =
    | {kind: 'text'; text: string}
    | {kind: 'question'; question_id: string; prompt: string; options: string[]}
    | {kind: 'recovery'; text: string; options: string[]};

export type Order =
    | {type: 'create_point'; point_id: string}
    | {type: 'attach_media'; point_id: string}
    | {type: 'record_answer'; point_id: string; question_id: string; answer: string; option_number: number | null}
    | {type: 'cancel_answers'; point_id: string}
    | {type: 'finish_point'; point_id: string};

export type Conversation = {
    bot: Bot | null;
    step: StepName;
    mistakes: number;
    answered_question_ids: string[];
    point_id: string | null;
};

export type StepResult = {
    conversation: Conversation;
    bot_says: BotMessage[];
    orders: Order[];
    bubble: Bubble;
    recovery_choice: number | null;
};
