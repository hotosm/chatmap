const ZOOM = 18;

export function tileUrl(longitude: number, latitude: number): string {
    const tiles = 2 ** ZOOM;
    const radians = (latitude * Math.PI) / 180;
    const row = Math.floor(((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * tiles);
    const column = Math.floor(((longitude + 180) / 360) * tiles);

    return `https://tile.openstreetmap.org/${ZOOM}/${column}/${row}.png`;
}
