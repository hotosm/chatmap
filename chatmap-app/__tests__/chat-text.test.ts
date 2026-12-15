import {formatDuration} from '@/ui/chat/format-duration';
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
