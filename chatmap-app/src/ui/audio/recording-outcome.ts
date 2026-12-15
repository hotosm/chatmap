import type {Cancelled, MediaCaptured} from '@/capture';

export type RecordingOutcome = {result: MediaCaptured | Cancelled; discard: string | null};

export function recordingOutcome(keep: boolean, uri: string | null): RecordingOutcome {
    if (keep && uri !== null) {
        return {result: {kind: 'captured', media: 'audio', file: uri}, discard: null};
    }

    return {result: {kind: 'cancelled'}, discard: uri};
}
