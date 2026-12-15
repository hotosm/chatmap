import * as Crypto from 'expo-crypto';
import {Directory, File, Paths} from 'expo-file-system';

import type {MediaFiles} from './types';

const FOLDER_NAME = 'points-media';

function extensionOf(uri: string): string {
    const match = /\.([A-Za-z0-9]{1,5})(?:\?.*)?$/.exec(uri);

    return match ? match[1].toLowerCase() : 'jpg';
}

export function createMediaFolder(): MediaFiles {
    const directory = new Directory(Paths.document, FOLDER_NAME);

    return {
        async keep(temporaryUri) {
            directory.create({idempotent: true, intermediates: true});

            const target = new File(directory, `${Crypto.randomUUID()}.${extensionOf(temporaryUri)}`);
            await new File(temporaryUri).copy(target);

            return target.uri;
        },
        async stored() {
            if (!directory.exists) {
                return [];
            }

            return directory
                .list()
                .filter((entry): entry is File => entry instanceof File)
                .map((file) => file.uri);
        },
        async delete(uri) {
            const file = new File(uri);

            if (file.exists) {
                file.delete();
            }
        },
    };
}
