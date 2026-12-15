import {useEffect, useState} from 'react';

import type {ChatView} from '@/mapping';
import type {App} from '@/wiring';

export function useChat(app: App, mapId: string): ChatView | null {
    const [chat, setChat] = useState<{mapId: string; view: ChatView} | null>(null);

    useEffect(() => app.mapping.watch(mapId, (view) => setChat({mapId, view})), [app, mapId]);

    return chat !== null && chat.mapId === mapId ? chat.view : null;
}
