import {useEffect, useRef, useState} from 'react';

import type {ReadConnection, Storage} from '@/storage';

export function useStorageQuery<T>(storage: Storage, read: (db: ReadConnection) => Promise<T>): T | null {
    const [value, setValue] = useState<T | null>(null);
    const latestRead = useRef(read);

    useEffect(() => {
        latestRead.current = read;
    });

    useEffect(() => {
        let active = true;

        const load = () => {
            storage
                .read((db) => latestRead.current(db))
                .then((next) => {
                    if (active) {
                        setValue(next);
                    }
                })
                .catch((error: unknown) => console.warn('Reading from the phone failed', error));
        };

        load();
        const stop = storage.onCommit(load);

        return () => {
            active = false;
            stop();
        };
    }, [storage]);

    return value;
}
