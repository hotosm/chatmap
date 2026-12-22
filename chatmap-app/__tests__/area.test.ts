import {areaAround, areaOutline, isInside} from '@/features/location/area';

const BARILOCHE = {latitude: -41.13, longitude: -71.31};

describe('the area saved for offline use', () => {
    it('reaches five kilometres to each side of its center', () => {
        const [west, south, east, north] = areaAround(BARILOCHE);

        expect((north - south) * 111.32).toBeCloseTo(10, 5);
        expect((east - west) * 111.32 * Math.cos((BARILOCHE.latitude * Math.PI) / 180)).toBeCloseTo(10, 5);
    });

    it('tells whether a place is inside it', () => {
        const area = areaAround(BARILOCHE);

        expect(isInside(area, BARILOCHE)).toBe(true);
        expect(isInside(area, {latitude: -41.17, longitude: -71.31})).toBe(true);
        expect(isInside(area, {latitude: -41.2, longitude: -71.31})).toBe(false);
    });

    it('is drawn as a closed rectangle', () => {
        const ring = areaOutline([1, 2, 3, 4]).geometry.coordinates[0];

        expect(ring).toHaveLength(5);
        expect(ring[0]).toEqual(ring[4]);
    });
});
