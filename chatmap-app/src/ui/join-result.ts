import type {JoinOutcome} from '@/maps';

export type JoinResult = {final: boolean; message: string};

const NO_LONGER_VALID = 'This invitation is no longer valid. Ask the map owner for a new QR.';

function nameOf(mapName: string): string {
    return mapName === '' ? 'Untitled map' : mapName;
}

export function joinResult(outcome: JoinOutcome | null): JoinResult {
    if (outcome === null) {
        return {final: true, message: NO_LONGER_VALID};
    }

    switch (outcome.kind) {
        case 'joined':
            return {final: true, message: `You joined ${nameOf(outcome.map.map_name)}.`};
        case 'already_member':
            return {final: true, message: `You are already a contributor of ${nameOf(outcome.map.map_name)}.`};
        case 'invalid_invitation':
            return {final: true, message: NO_LONGER_VALID};
        case 'removed':
            return {final: true, message: 'You were removed from this map.'};
        case 'unreachable':
            return {final: false, message: 'Could not join. Check your connection and try again.'};
        case 'unexpected':
            return {final: false, message: 'Something went wrong while joining. Try again.'};
        case 'nickname_required':
            return {final: false, message: 'Choose a nickname to join.'};
    }
}
