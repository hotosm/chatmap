import {createContext, useContext, type ReactNode} from 'react';

import type {App} from '@/wiring';

const AppContext = createContext<App | null>(null);

export function AppProvider({app, children}: {app: App; children: ReactNode}) {
    return <AppContext.Provider value={app}>{children}</AppContext.Provider>;
}

export function useApp(): App {
    const app = useContext(AppContext);

    if (app === null) {
        throw new Error('The screen was shown before the app was open');
    }

    return app;
}
