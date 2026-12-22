import {focusManager, QueryClient} from '@tanstack/react-query';
import {AppState, Platform} from 'react-native';

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            retry: 1,
            staleTime: 10_000,
        },
    },
});

export const queryKeys = {
    local: ['local'] as const,
    localMaps: ['local', 'maps'] as const,
    localChat: (mapId: string) => ['local', 'chat', mapId] as const,
    serverMaps: ['server', 'maps'] as const,
    history: (mapId: string) => ['history', mapId] as const,
};

export function setupQueryFocusManager(): () => void {
    if (Platform.OS === 'web') {
        return () => undefined;
    }

    const subscription = AppState.addEventListener('change', (status) => {
        focusManager.setFocused(status === 'active');
    });

    return () => subscription.remove();
}
