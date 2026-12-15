import {formatDuration} from '@/ui/chat/format-duration';
import {formatMessageTime} from '@/ui/chat/format-message-time';
import {rejectionText} from '@/ui/chat/rejection-text';
import {tileUrl} from '@/ui/chat/tile-url';

describe('the reason shown for what the server rejected', () => {
    it.each([
        ['not_authorized', 'You can no longer contribute to this map.'],
        ['contributor_removed', 'You can no longer contribute to this map.'],
        ['map_not_found', 'This map no longer exists.'],
        ['anything_else', 'The server rejected this point.'],
    ])('for a point with the reason %s', (reason, text) => {
        expect(rejectionText({part: 'location'}, reason)).toBe(text);
    });

    it.each([
        ['unsupported_media_type', 'photo', 'This file type is not supported.'],
        ['file_missing', 'video', 'The video is no longer on this device.'],
        ['not_authorized', 'audio', 'This audio could not be attached to its point.'],
        ['contributor_removed', 'photo', 'This photo could not be attached to its point.'],
        ['anything_else', 'photo', 'The server rejected this photo.'],
    ] as const)('for a media with the reason %s', (reason, media, text) => {
        expect(rejectionText({part: 'media', media}, reason)).toBe(text);
    });

    it.each([
        ['survey_closed', 'The survey for this map was turned off. You can keep mapping.'],
        ['not_authorized', 'This answer could not be saved on its point.'],
        ['anything_else', 'The server rejected this answer.'],
    ])('for an answer with the reason %s', (reason, text) => {
        expect(rejectionText({part: 'answer'}, reason)).toBe(text);
    });
});

describe('the duration of a recording or a sound', () => {
    it.each([
        [0, '0:00'],
        [5, '0:05'],
        [59.9, '0:59'],
        [60, '1:00'],
        [125, '2:05'],
        [-3, '0:00'],
        [3600, '60:00'],
    ])('writes %s seconds as %s', (seconds, text) => {
        expect(formatDuration(seconds)).toBe(text);
    });
});

describe('the tile of the map under a location', () => {
    it('is the tile that holds the point, at the zoom where a block is seen', () => {
        expect(tileUrl(0, 0)).toBe('https://tile.openstreetmap.org/18/131072/131072.png');
    });

    it('moves west and south with the coordinates', () => {
        const buenosAires = tileUrl(-58.38, -34.6);

        expect(buenosAires).toBe('https://tile.openstreetmap.org/18/88560/157954.png');
    });

    it('moves east and north with the coordinates', () => {
        expect(tileUrl(2.35, 48.85)).toBe('https://tile.openstreetmap.org/18/132783/90192.png');
    });
});

describe('the time shown under a message', () => {
    const now = new Date(2026, 11, 15, 18, 0).getTime();

    it.each([
        ['today in the afternoon', new Date(2026, 11, 15, 14, 32), '14:32'],
        ['today with the hour and the minutes padded', new Date(2026, 11, 15, 9, 5), '09:05'],
        ['today just after midnight', new Date(2026, 11, 15, 0, 1), '00:01'],
        ['yesterday just before midnight', new Date(2026, 11, 14, 23, 59), '14 Dec 23:59'],
        ['another day of the month', new Date(2026, 11, 1, 8, 0), '1 Dec 08:00'],
        ['another month of the year', new Date(2026, 0, 31, 20, 15), '31 Jan 20:15'],
        ['the same day number of another month', new Date(2026, 10, 15, 14, 32), '15 Nov 14:32'],
        ['the last day of another year', new Date(2025, 11, 31, 22, 0), '31 Dec 2025 22:00'],
    ])('for %s', (_name, time, text) => {
        expect(formatMessageTime(time.getTime(), now)).toBe(text);
    });

    it('shows the year for the same day and month of another year', () => {
        expect(formatMessageTime(new Date(2025, 11, 15, 14, 32).getTime(), now)).toBe('15 Dec 2025 14:32');
    });
});
