import {formatMoment, joinMessage, lostMapsNotice, parseInvitation} from '@/features/maps/maps';

jest.mock('@/lib/api', () => ({joinInvitation: jest.fn(), listMaps: jest.fn()}));
jest.mock('@/lib/db', () => ({localQueryOptions: jest.fn(), withTransaction: jest.fn()}));
jest.mock('@/lib/files', () => ({deleteMediaFile: jest.fn()}));
jest.mock('expo-router', () => ({useFocusEffect: jest.fn()}));

const TOKEN = 'Ab_9-xY';

describe('parseInvitation', () => {
    it('reads the token of a ChatMap invitation', () => {
        expect(parseInvitation(`hot-chatmap://join?token=${TOKEN}`)).toBe(TOKEN);
        expect(parseInvitation(`  hot-chatmap://join?token=${TOKEN}\n`)).toBe(TOKEN);
    });

    it('rejects what is not a ChatMap invitation', () => {
        expect(parseInvitation(`https://example.org/join?token=${TOKEN}`)).toBeNull();
        expect(parseInvitation(`hot-chatmap://other?token=${TOKEN}`)).toBeNull();
        expect(parseInvitation('hot-chatmap://join')).toBeNull();
        expect(parseInvitation('hot-chatmap://join?token=bad token!')).toBeNull();
        expect(parseInvitation('just some text')).toBeNull();
    });
});

describe('joinMessage', () => {
    it('ends the join with the result the server gave', () => {
        expect(joinMessage({kind: 'joined', mapName: 'River survey'})).toEqual({
            final: true,
            text: 'You joined River survey.',
        });
        expect(joinMessage({kind: 'already_member', mapName: ''})).toEqual({
            final: true,
            text: 'You are already a contributor of Untitled map.',
        });
        expect(joinMessage({kind: 'invalid_invitation'})).toEqual({
            final: true,
            text: 'This invitation is no longer valid. Ask the map owner for a new QR.',
        });
        expect(joinMessage({kind: 'removed'})).toEqual({final: true, text: 'You were removed from this map.'});
    });

    it('lets the mapper try again when the join could not be done', () => {
        expect(joinMessage({kind: 'unreachable'}).final).toBe(false);
        expect(joinMessage({kind: 'unexpected'}).final).toBe(false);
    });
});

describe('lostMapsNotice', () => {
    it('names the map and how many points were not sent', () => {
        expect(lostMapsNotice([{name: 'River survey', unsentPoints: 2}])).toEqual({
            title: 'Map unavailable',
            message: 'You no longer have access to "River survey". 2 pending points were not sent.',
        });
    });

    it('lists every lost map, and says nothing about points when none were pending', () => {
        expect(
            lostMapsNotice([
                {name: 'River survey', unsentPoints: 1},
                {name: '', unsentPoints: 0},
            ]),
        ).toEqual({
            title: 'Maps unavailable',
            message:
                'You no longer have access to "River survey". 1 pending point was not sent.\n\n' +
                'You no longer have access to "Untitled map".',
        });
    });
});

describe('formatMoment', () => {
    const now = new Date(2026, 11, 22, 18, 0).getTime();

    it('shows the clock for today, the day for this year, and the year for an older one', () => {
        expect(formatMoment(new Date(2026, 11, 22, 9, 5).getTime(), now)).toBe('09:05');
        expect(formatMoment(new Date(2026, 11, 12, 14, 32).getTime(), now)).toBe('12 Dec 14:32');
        expect(formatMoment(new Date(2025, 2, 3, 8, 0).getTime(), now)).toBe('3 Mar 2025 08:00');
    });
});
