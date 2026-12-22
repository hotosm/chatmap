import Constants from 'expo-constants';

import {LEAFLET_SCRIPT, LEAFLET_STYLE} from './leaflet-source';

export type Coordinates = {latitude: number; longitude: number};

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const MAP_USER_AGENT = `ChatMap-app/${Constants.expoConfig?.version ?? 'unknown'}`;
export const PICKER_ZOOM = 17;
export const TILE_SIZE = 256;

const PIN_SVG =
    '<svg id="pin" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M15 0C6.7 0 0 6.7 0 15c0 11.2 15 27 15 27s15-15.8 15-27C30 6.7 23.3 0 15 0z" fill="#D73F3F"/>' +
    '<circle cx="15" cy="15" r="5.5" fill="#FFFFFF"/></svg>';

const PAGE_STYLE =
    'html,body,#map{margin:0;height:100%;}' +
    '#pin{position:absolute;left:50%;top:50%;width:30px;height:42px;margin:-42px 0 0 -15px;z-index:1000;pointer-events:none;}';

export function mapPage(center: Coordinates): string {
    const setup = [
        `var map = L.map('map', {zoomControl: true}).setView([${Number(center.latitude)}, ${Number(center.longitude)}], ${PICKER_ZOOM});`,
        `L.tileLayer(${JSON.stringify(OSM_TILE_URL)}, {maxZoom: 19, attribution: ${JSON.stringify(OSM_ATTRIBUTION)}}).addTo(map);`,
        'function reportCenter() {',
        '  var center = map.getCenter();',
        '  window.ReactNativeWebView.postMessage(JSON.stringify({latitude: center.lat, longitude: center.lng}));',
        '}',
        "map.on('moveend', reportCenter);",
        'reportCenter();',
    ].join('\n');

    return [
        '<!doctype html><html><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
        `<style>${LEAFLET_STYLE}${PAGE_STYLE}</style></head>`,
        `<body><div id="map"></div>${PIN_SVG}`,
        `<script>${LEAFLET_SCRIPT}</script>`,
        `<script>${setup}</script>`,
        '</body></html>',
    ].join('');
}

export function parseCenterMessage(data: string): Coordinates | null {
    try {
        const parsed = JSON.parse(data) as {latitude?: unknown; longitude?: unknown};
        const {latitude, longitude} = parsed;
        if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
        return {latitude, longitude};
    } catch {
        return null;
    }
}

export function tileOf({latitude, longitude}: Coordinates, zoom: number) {
    const tiles = 2 ** zoom;
    const radians = (latitude * Math.PI) / 180;
    const exactX = ((longitude + 180) / 360) * tiles;
    const exactY = ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * tiles;
    const x = Math.floor(exactX);
    const y = Math.floor(exactY);

    return {
        url: OSM_TILE_URL.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y)),
        offsetX: (exactX - x) * TILE_SIZE,
        offsetY: (exactY - y) * TILE_SIZE,
    };
}
