import type {Maps, MapsEvent} from '@/maps';
import type {Storage} from '@/storage';

type Removed = Extract<MapsEvent, {kind: 'removed'}>;

export type Notice = {title: string; message: string};

function describe({map_name: name, discarded}: Removed): string {
    const base = `You no longer have access to "${name ?? 'Untitled map'}".`;

    if (discarded === 0) {
        return base;
    }

    return `${base} ${discarded} pending ${discarded === 1 ? 'point was' : 'points were'} not sent.`;
}

export function lostMapsNotice(removed: Removed[]): Notice {
    return {
        title: removed.length === 1 ? 'Map unavailable' : 'Maps unavailable',
        message: removed.map(describe).join('\n\n'),
    };
}

export function watchLostMaps(options: {
    maps: Pick<Maps, 'onEvent'>;
    storage: Pick<Storage, 'onCommit'>;
    show: (notice: Notice) => void;
}): () => void {
    let lost: Removed[] = [];

    const stopEvents = options.maps.onEvent(async (_db, event) => {
        if (event.kind === 'removed') {
            lost.push(event);
        }
    });

    const stopCommits = options.storage.onCommit(() => {
        if (lost.length === 0) {
            return;
        }

        const notice = lostMapsNotice(lost);
        lost = [];
        options.show(notice);
    });

    return () => {
        stopEvents();
        stopCommits();
    };
}
