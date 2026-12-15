import {File} from 'expo-file-system';
import {fetch as expoFetch} from 'expo/fetch';

import {contributorSecret} from './secret';
import type {ApiDependencies} from './types';

export function phoneApiDependencies(): Omit<ApiDependencies, 'reachability'> {
    const baseUrl = process.env.EXPO_PUBLIC_API_URL;

    if (!baseUrl) {
        throw new Error('EXPO_PUBLIC_API_URL is not set. Copy .env.example to .env.local and set the server address.');
    }

    return {
        baseUrl,
        secret: contributorSecret,
        fetch: (url, init) => fetch(url, init),
        uploadFetch: (url, init) => expoFetch(url, init),
        openFile: (uri) => {
            const file = new File(uri);

            return file.exists ? file : null;
        },
    };
}
