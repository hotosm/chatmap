import type {App} from '@/wiring';
import {createPhoneApp} from '@/wiring/phone';

const kept = globalThis as {chatmapApp?: Promise<App>};

export function openApp(): Promise<App> {
    kept.chatmapApp ??= createPhoneApp().catch((error: unknown) => {
        kept.chatmapApp = undefined;
        throw error;
    });

    return kept.chatmapApp;
}
