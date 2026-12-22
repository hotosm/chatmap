import {clampOffset, clampScale, MAX_SCALE, NO_ZOOM, zoomAt} from '@/features/viewer/zoom';

describe('photo zoom', () => {
    it('stays between the photo as it fits and four times that size', () => {
        expect(clampScale(0.4)).toBe(1);
        expect(clampScale(2)).toBe(2);
        expect(clampScale(9)).toBe(MAX_SCALE);
    });

    it('does not let the photo be dragged past its edges', () => {
        expect(clampOffset(500, 2, 400)).toBe(200);
        expect(clampOffset(-500, 2, 400)).toBe(-200);
        expect(clampOffset(50, 1, 400)).toBe(0);
    });

    it('keeps the touched spot under the finger when zooming there', () => {
        const zoomed = zoomAt(NO_ZOOM, 2, 300, 200, 400, 800);

        expect(zoomed).toEqual({scale: 2, x: -100, y: 200});
    });

    it('goes back to the center when zoomed all the way out', () => {
        expect(zoomAt({scale: 3, x: 120, y: -80}, 0.5, 10, 10, 400, 800)).toEqual(NO_ZOOM);
    });
});
