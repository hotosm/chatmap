import {useQuery} from '@tanstack/react-query';
import * as Location from 'expo-location';

import type {Coordinates} from './area';

function coordinatesOf(location: Location.LocationObject): Coordinates {
    return {latitude: location.coords.latitude, longitude: location.coords.longitude};
}

export function useCurrentPosition(enabled: boolean) {
    const lastKnown = useQuery({
        queryKey: ['position', 'last-known'],
        queryFn: async () => {
            const location = await Location.getLastKnownPositionAsync();
            return location ? coordinatesOf(location) : null;
        },
        enabled,
        networkMode: 'always',
        retry: false,
        staleTime: Infinity,
        gcTime: 0,
    });
    const current = useQuery({
        queryKey: ['position', 'current'],
        queryFn: async () => coordinatesOf(await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced})),
        enabled,
        networkMode: 'always',
        retry: false,
        staleTime: Infinity,
        gcTime: 0,
    });

    const position = current.data ?? lastKnown.data ?? null;

    return {
        position,
        mapStart: lastKnown.data ?? current.data ?? null,
        failed: current.isError && position === null,
        tryAgain: () => void current.refetch(),
    };
}
