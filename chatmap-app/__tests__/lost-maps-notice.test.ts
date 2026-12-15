import type {MapsEvent} from '@/maps';
import {createStorage, type Storage, type WriteConnection} from '@/storage';
import {lostMapsNotice, watchLostMaps} from '@/ui/lost-maps-notice';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

type Removed = Extract<MapsEvent, {kind: 'removed'}>;

function removed(mapId: string, name: string | null, discarded: number): Removed {
    return {kind: 'removed', map_id: mapId, map_name: name, discarded};
}

describe('the notice of a map the mapper lost', () => {
    it('names the map, and says nothing about points when none was waiting', () => {
        expect(lostMapsNotice([removed('a', 'Trees', 0)])).toEqual({
            title: 'Map unavailable',
            message: 'You no longer have access to "Trees".',
        });
    });

    it('says how many pending points were not sent, in singular and plural', () => {
        expect(lostMapsNotice([removed('a', 'Trees', 1)]).message).toBe(
            'You no longer have access to "Trees". 1 pending point was not sent.',
        );
        expect(lostMapsNotice([removed('a', 'Trees', 3)]).message).toBe(
            'You no longer have access to "Trees". 3 pending points were not sent.',
        );
    });

    it('calls a map without a name untitled', () => {
        expect(lostMapsNotice([removed('a', null, 0)]).message).toBe('You no longer have access to "Untitled map".');
    });

    it('gathers several maps in one notice, each in its own paragraph', () => {
        expect(lostMapsNotice([removed('a', 'Trees', 0), removed('b', 'Birds', 2)])).toEqual({
            title: 'Maps unavailable',
            message:
                'You no longer have access to "Trees".\n\nYou no longer have access to "Birds". 2 pending points were not sent.',
        });
    });
});

describe('watching the maps the mapper loses', () => {
    type Harness = {storage: Storage; shown: {title: string; message: string}[]; tell(db: WriteConnection, event: MapsEvent): Promise<void>; stop: () => void};

    async function startHarness(): Promise<Harness> {
        const storage = await createStorage(openNodeSqliteDriver(), []);
        const shown: {title: string; message: string}[] = [];
        const listeners = new Set<(db: WriteConnection, event: MapsEvent) => Promise<void>>();

        const stop = watchLostMaps({
            maps: {
                onEvent: (listener) => {
                    listeners.add(listener);

                    return () => listeners.delete(listener);
                },
            },
            storage,
            show: (notice) => shown.push(notice),
        });

        return {
            storage,
            shown,
            stop,
            tell: async (db, event) => {
                for (const listener of listeners) {
                    await listener(db, event);
                }
            },
        };
    }

    it('shows one notice for all the maps lost in one change, once it was committed', async () => {
        const harness = await startHarness();

        await harness.storage.transaction(async (db) => {
            await harness.tell(db, removed('a', 'Trees', 1));
            await harness.tell(db, removed('b', 'Birds', 0));
            expect(harness.shown).toEqual([]);
        });

        expect(harness.shown).toEqual([lostMapsNotice([removed('a', 'Trees', 1), removed('b', 'Birds', 0)])]);
    });

    it('shows nothing for what is not a lost map', async () => {
        const harness = await startHarness();

        await harness.storage.transaction((db) => harness.tell(db, {kind: 'bot_gone', map_id: 'a'}));

        expect(harness.shown).toEqual([]);
    });

    it('does not show the same map twice', async () => {
        const harness = await startHarness();

        await harness.storage.transaction((db) => harness.tell(db, removed('a', 'Trees', 0)));
        await harness.storage.transaction(async () => undefined);

        expect(harness.shown).toHaveLength(1);
    });

    it('shows nothing after it was stopped', async () => {
        const harness = await startHarness();
        harness.stop();

        await harness.storage.transaction((db) => harness.tell(db, removed('a', 'Trees', 0)));

        expect(harness.shown).toEqual([]);
    });
});
