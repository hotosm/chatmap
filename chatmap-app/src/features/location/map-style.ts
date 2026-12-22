import {TransformRequestManager} from '@maplibre/maplibre-react-native';
import Constants from 'expo-constants';

export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const MAP_ATTRIBUTION = '© OpenMapTiles © OpenStreetMap';

const MAP_USER_AGENT = `ChatMap-app/${Constants.expoConfig?.version ?? 'unknown'}`;

export function identifyMapRequests(): void {
    TransformRequestManager.addHeader({
        id: 'chatmap-user-agent',
        match: /tiles\.openfreemap\.org/,
        name: 'User-Agent',
        value: MAP_USER_AGENT,
    });
}
