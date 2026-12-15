import {parsePageMessage} from '@/ui/location/page-message';
import {pickerView, type Fix} from '@/ui/location/picker-view';

const LOCATED: Fix = {status: 'located', coordinates: {latitude: -34.6, longitude: -58.38}, accuracy: 12.4};

describe('what the picker offers for the current location', () => {
    it.each([
        [{status: 'locating'} as Fix, false, 'Locating…'],
        [{status: 'denied'} as Fix, false, 'Location permission denied'],
        [{status: 'failed'} as Fix, false, 'Could not get your location'],
        [LOCATED, true, 'Accurate to 12 meters'],
        [{...LOCATED, accuracy: null} as Fix, true, 'Located'],
    ])('is %j, enabled %s, saying "%s"', (fix, enabled, detail) => {
        const view = pickerView({fix, mapShown: true, mapFailed: false, center: null});

        expect(view.current).toEqual({enabled, detail});
    });

    it('does not depend on the map, so it can be sent without a connection', () => {
        const view = pickerView({fix: LOCATED, mapShown: false, mapFailed: false, center: null});

        expect(view.current.enabled).toBe(true);
    });
});

describe('what the picker offers for the place chosen on the map', () => {
    const center = {latitude: 1, longitude: 2};

    it('asks to move the map until the map says where its center is', () => {
        const view = pickerView({fix: LOCATED, mapShown: true, mapFailed: false, center: null});

        expect(view.selected).toEqual({enabled: false, detail: 'Move the map to place the pin'});
    });

    it('is enabled once the map has a center', () => {
        const view = pickerView({fix: LOCATED, mapShown: true, mapFailed: false, center});

        expect(view.selected.enabled).toBe(true);
    });

    it('needs a connection when the map was never shown, even with a center', () => {
        const view = pickerView({fix: LOCATED, mapShown: false, mapFailed: false, center});

        expect(view.selected).toEqual({enabled: false, detail: 'Needs a connection'});
    });

    it('says the map could not load when it failed, and is not enabled', () => {
        const view = pickerView({fix: LOCATED, mapShown: true, mapFailed: true, center});

        expect(view.selected).toEqual({enabled: false, detail: 'The map could not load'});
    });
});

describe('what the picker says in place of the map', () => {
    it('says nothing while the map is shown', () => {
        expect(pickerView({fix: LOCATED, mapShown: true, mapFailed: false, center: null}).mapNotice).toBeNull();
    });

    it('says the map needs a connection, and that the current location can still be sent', () => {
        expect(pickerView({fix: LOCATED, mapShown: false, mapFailed: false, center: null}).mapNotice).toBe(
            'The map needs a connection. You can still send your current location.',
        );
    });

    it('says the map could not load when it failed, whether or not it was shown', () => {
        expect(pickerView({fix: LOCATED, mapShown: false, mapFailed: true, center: null}).mapNotice).toBe(
            'The map could not load. You can still send your current location.',
        );
    });

    it('says the map could not load, and that the current location can still be sent', () => {
        expect(pickerView({fix: LOCATED, mapShown: true, mapFailed: true, center: null}).mapNotice).toBe(
            'The map could not load. You can still send your current location.',
        );
    });
});

describe('what the page of the map tells the app', () => {
    it.each([
        ['{"type":"ready"}', {type: 'ready'}],
        ['{"type":"failed"}', {type: 'failed'}],
        ['{"type":"center","latitude":-34.6,"longitude":-58.38}', {type: 'center', latitude: -34.6, longitude: -58.38}],
    ])('reads %s', (data, message) => {
        expect(parsePageMessage(data)).toEqual(message);
    });

    it.each([
        ['text that is not JSON', 'hello'],
        ['something that is not a message', '{"type":"other"}'],
        ['a center without numbers', '{"type":"center","latitude":"x","longitude":1}'],
        ['a center without a longitude', '{"type":"center","latitude":1}'],
        ['null', 'null'],
    ])('ignores %s', (_description, data) => {
        expect(parsePageMessage(data)).toBeNull();
    });
});
