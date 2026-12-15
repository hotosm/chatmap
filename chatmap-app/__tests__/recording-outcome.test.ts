import {recordingOutcome} from '@/ui/audio/recording-outcome';

describe('what happens with a recording when it ends', () => {
    it('is sent, and not deleted, when the mapper stops it', () => {
        expect(recordingOutcome(true, 'file:///recording.m4a')).toEqual({
            result: {kind: 'captured', media: 'audio', file: 'file:///recording.m4a'},
            discard: null,
        });
    });

    it('is cancelled, and its file deleted, when the mapper throws it away', () => {
        expect(recordingOutcome(false, 'file:///recording.m4a')).toEqual({
            result: {kind: 'cancelled'},
            discard: 'file:///recording.m4a',
        });
    });

    it('is cancelled, with nothing to delete, when it left no file, whether it was kept or not', () => {
        expect(recordingOutcome(true, null)).toEqual({result: {kind: 'cancelled'}, discard: null});
        expect(recordingOutcome(false, null)).toEqual({result: {kind: 'cancelled'}, discard: null});
    });
});
