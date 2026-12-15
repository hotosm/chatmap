import type {App} from '@/wiring';
import {createPhoneApp} from '@/wiring/phone';

let opening: Promise<App> | null = null;

export function openApp(): Promise<App> {
    opening ??= createPhoneApp().catch((error: unknown) => {
        opening = null;
        throw error;
    });

    return opening;
}
