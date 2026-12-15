import type {MediaKind} from '@/conversation';

export type PartState =
    | {state: 'waiting'}
    | {state: 'sent'}
    | {state: 'rejected'; reason: string}
    | {state: 'stuck'};

export type PointStatus = {
    point_id: string;
    server_id: string | null;
    location: PartState;
    media: {file: string; state: PartState} | null;
    answers: {question_id: string; state: PartState}[];
};

export type Delivery = {point_id: string; server_id: string};

export type HistoryPoint = {
    server_id: string;
    time: number;
    latitude: number;
    longitude: number;
    media: {id: string; kind: MediaKind} | null;
    answers: {
        question: string;
        answer: string;
        option_number: number | null;
        options: string[] | null;
    }[];
};

export type HistoryState = {
    points: HistoryPoint[];
    status: 'ready' | 'loading_more' | 'failed' | 'forbidden';
    has_more: boolean;
};

export type TranscriptEntry =
    | {id: number; time: number; sender: 'bot'; kind: 'text'; text: string}
    | {
          id: number;
          time: number;
          sender: 'bot';
          kind: 'question';
          point_id: string;
          question_id: string;
          prompt: string;
          options: string[];
      }
    | {id: number; time: number; sender: 'bot'; kind: 'recovery'; text: string; options: string[]}
    | {id: number; time: number; sender: 'user'; kind: 'text'; text: string}
    | {
          id: number;
          time: number;
          sender: 'user';
          kind: 'location';
          latitude: number;
          longitude: number;
          point_id: string | null;
      }
    | {
          id: number;
          time: number;
          sender: 'user';
          kind: 'media';
          media_kind: MediaKind;
          point_id: string | null;
          file: string | null;
      }
    | {
          id: number;
          time: number;
          sender: 'user';
          kind: 'answer';
          point_id: string;
          question_id: string;
          text: string;
          option_number: number | null;
          cancelled: boolean;
      }
    | {id: number; time: number; sender: 'user'; kind: 'recovery_choice'; option_number: number; text: string};

export type TimelineInput = {
    transcript: TranscriptEntry[];
    points: PointStatus[];
    deliveries: Delivery[];
    history: HistoryState;
    online: boolean;
    options_are_tappable: boolean;
};

export type NoticeName = 'load_more' | 'loading_more' | 'history_offline' | 'history_failed' | 'no_access';

export type Mark =
    | {state: 'none'}
    | {state: 'waiting'}
    | {state: 'sent'}
    | {state: 'not_saved'}
    | {state: 'rejected'; reason: string; point_id: string; actions: ['dismiss']}
    | {state: 'stuck'; point_id: string; actions: ['retry', 'discard']};

export type MediaSource =
    | {from: 'file'; file: string}
    | {from: 'server'; media_id: string}
    | {from: 'unavailable'; because: 'offline' | 'not_loaded'};

export type Item =
    | {kind: 'notice'; key: string; notice: NoticeName}
    | {kind: 'bot_text'; key: string; text: string}
    | {
          kind: 'bot_question';
          key: string;
          question_id: string;
          prompt: string;
          options: string[];
          chosen_option_number: number | null;
          tappable: boolean;
      }
    | {
          kind: 'bot_recovery';
          key: string;
          text: string;
          options: string[];
          chosen_option_number: number | null;
          tappable: boolean;
      }
    | {kind: 'user_text'; key: string; time: number; text: string}
    | {kind: 'user_location'; key: string; time: number; latitude: number; longitude: number; mark: Mark}
    | {kind: 'user_media'; key: string; time: number; media_kind: MediaKind; source: MediaSource; mark: Mark}
    | {kind: 'user_answer'; key: string; time: number; text: string; mark: Mark};
