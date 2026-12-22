export type Coordinates = {latitude: number; longitude: number};

export type Bounds = [west: number, south: number, east: number, north: number];

export const AREA_RADIUS_KM = 5;

const KM_PER_DEGREE = 111.32;

export function areaAround({latitude, longitude}: Coordinates, radiusKm: number = AREA_RADIUS_KM): Bounds {
    const latitudeSpan = radiusKm / KM_PER_DEGREE;
    const longitudeSpan = radiusKm / (KM_PER_DEGREE * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01));

    return [
        Math.max(longitude - longitudeSpan, -180),
        Math.max(latitude - latitudeSpan, -85),
        Math.min(longitude + longitudeSpan, 180),
        Math.min(latitude + latitudeSpan, 85),
    ];
}

export function isInside([west, south, east, north]: Bounds, {latitude, longitude}: Coordinates): boolean {
    return latitude >= south && latitude <= north && longitude >= west && longitude <= east;
}

export function areaOutline([west, south, east, north]: Bounds) {
    return {
        type: 'Feature' as const,
        properties: {},
        geometry: {
            type: 'Polygon' as const,
            coordinates: [
                [
                    [west, south],
                    [east, south],
                    [east, north],
                    [west, north],
                    [west, south],
                ],
            ],
        },
    };
}
