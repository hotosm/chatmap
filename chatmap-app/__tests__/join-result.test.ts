import type {JoinOutcome} from '@/maps';
import {joinResult} from '@/ui/join-result';

const TREES = {map_id: 'map-1', map_name: 'Trees'};

describe('what the mapper is told after trying to join', () => {
    it.each([
        ['joined', {kind: 'joined', map: TREES}, 'You joined Trees.'],
        ['already_member', {kind: 'already_member', map: TREES}, 'You are already a contributor of Trees.'],
        [
            'invalid_invitation',
            {kind: 'invalid_invitation'},
            'This invitation is no longer valid. Ask the map owner for a new QR.',
        ],
        ['removed', {kind: 'removed'}, 'You were removed from this map.'],
    ] as [string, JoinOutcome, string][])('is final for %s, and the form is replaced by the message', (_kind, outcome, message) => {
        expect(joinResult(outcome)).toEqual({final: true, message});
    });

    it.each([
        ['unreachable', {kind: 'unreachable'}, 'Could not join. Check your connection and try again.'],
        ['unexpected', {kind: 'unexpected'}, 'Something went wrong while joining. Try again.'],
        ['nickname_required', {kind: 'nickname_required'}, 'Choose a nickname to join.'],
    ] as [string, JoinOutcome, string][])('keeps the form, with what was typed, for %s', (_kind, outcome, message) => {
        expect(joinResult(outcome)).toEqual({final: false, message});
    });

    it('names a map without a name as untitled', () => {
        expect(joinResult({kind: 'joined', map: {map_id: 'map-1', map_name: ''}}).message).toBe('You joined Untitled map.');
    });

    it('has a message for an invitation that never had a token', () => {
        expect(joinResult(null)).toEqual({
            final: true,
            message: 'This invitation is no longer valid. Ask the map owner for a new QR.',
        });
    });
});
