import * as Location from 'expo-location';

import type {Fix} from './picker-view';

export async function locate(): Promise<Fix> {
    try {
        const {granted} = await Location.requestForegroundPermissionsAsync();

        if (!granted) {
            return {status: 'denied'};
        }

        const position = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High});
        const {latitude, longitude, accuracy} = position.coords;

        return {status: 'located', coordinates: {latitude, longitude}, accuracy};
    } catch (error) {
        console.error('Failed to get location:', error);

        return {status: 'failed'};
    }
}
