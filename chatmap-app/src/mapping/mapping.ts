import {
    allowed,
    startConversation,
    step,
    type BotMessage,
    type Conversation,
    type ConversationInput,
    type Order,
    type StepResult,
} from '@/conversation';
import type {ReadConnection, WriteConnection} from '@/storage';
import {buildTimeline, type TranscriptEntry} from '@/timeline';

import type {ChatView, Mapping, MappingOptions, SendInput, SendOutcome} from './types';

const KEEP_FOR_MS = 30 * 24 * 60 * 60 * 1000;

type EntryDraft = TranscriptEntry extends infer Entry ? (Entry extends {id: number} ? Omit<Entry, 'id'> : never) : never;

type TranscriptRow = {id: number; kind: string; cancelled: number; entry_json: string};

type RecordAnswerOrder = Extract<Order, {type: 'record_answer'}>;

function conversationInputOf(input: SendInput, pointId: string | null): ConversationInput {
    switch (input.type) {
        case 'location':
            return {type: 'location', point_id: pointId ?? ''};
        case 'media':
            return {type: 'media', media: input.media};
        default:
            return input;
    }
}

function answerTextOf(order: RecordAnswerOrder): string {
    return order.option_number === null ? order.answer : `${order.option_number}. ${order.answer}`;
}

function botEntryOf(message: BotMessage, after: Conversation): EntryDraft {
    switch (message.kind) {
        case 'text':
            return {sender: 'bot', kind: 'text', text: message.text};
        case 'recovery':
            return {sender: 'bot', kind: 'recovery', text: message.text, options: message.options};
        case 'question': {
            const questions = after.bot?.survey_questions ?? [];

            if (after.point_id === null) {
                throw new Error('A question was asked in a conversation that has no point');
            }

            return {
                sender: 'bot',
                kind: 'question',
                point_id: after.point_id,
                question_id: message.question_id,
                prompt: message.prompt,
                options: message.options,
                number: questions.findIndex((question) => question.id === message.question_id) + 1,
                of: questions.length,
            };
        }
    }
}

export function createMapping(options: MappingOptions): Mapping {
    const {storage, points, maps, history, connectivity, files, now, newId} = options;
    const log = options.log ?? ((message, error) => console.warn(message, error));

    async function loadConversation(db: ReadConnection, mapId: string): Promise<Conversation> {
        const row = await db.first<{state_json: string}>('SELECT state_json FROM conversations WHERE map_id = ?', [mapId]);

        return row === null ? startConversation() : (JSON.parse(row.state_json) as Conversation);
    }

    async function saveConversation(db: WriteConnection, mapId: string, conversation: Conversation): Promise<void> {
        await db.run(
            `INSERT INTO conversations (map_id, state_json) VALUES (?, ?)
             ON CONFLICT (map_id) DO UPDATE SET state_json = excluded.state_json`,
            [mapId, JSON.stringify(conversation)],
        );
    }

    async function addEntry(db: WriteConnection, mapId: string, at: number, entry: EntryDraft): Promise<void> {
        const pointId = 'point_id' in entry ? entry.point_id : null;

        await db.run(
            'INSERT INTO transcript (map_id, at, kind, point_id, entry_json) VALUES (?, ?, ?, ?, ?)',
            [mapId, at, entry.kind, pointId, JSON.stringify(entry)],
        );
    }

    async function userEntryOf(
        input: SendInput,
        before: Conversation,
        result: StepResult,
    ): Promise<EntryDraft | null> {
        if (result.bubble === 'none') {
            return null;
        }

        const answer = result.orders.find((order): order is RecordAnswerOrder => order.type === 'record_answer');

        if (answer !== undefined) {
            return {
                sender: 'user',
                kind: 'answer',
                point_id: answer.point_id,
                question_id: answer.question_id,
                text: answerTextOf(answer),
                option_number: answer.option_number,
                cancelled: false,
            };
        }

        if (result.recovery_choice !== null) {
            const {to_cancel: toCancel, to_restart: toRestart} = before.bot?.max_attempts ?? {to_cancel: '', to_restart: ''};
            const label = result.recovery_choice === 1 ? toCancel : toRestart;

            return {
                sender: 'user',
                kind: 'recovery_choice',
                option_number: result.recovery_choice,
                text: `${result.recovery_choice}. ${label}`,
            };
        }

        switch (input.type) {
            case 'text':
                return {sender: 'user', kind: 'text', text: input.text};
            case 'location': {
                const created = result.orders.find((order) => order.type === 'create_point');

                return {
                    sender: 'user',
                    kind: 'location',
                    latitude: input.latitude,
                    longitude: input.longitude,
                    point_id: created === undefined ? null : created.point_id,
                };
            }
            case 'media': {
                const attached = result.orders.find((order) => order.type === 'attach_media');

                return {
                    sender: 'user',
                    kind: 'media',
                    media_kind: input.media,
                    point_id: attached === undefined ? null : attached.point_id,
                    file: attached === undefined ? await files.keep(input.file) : null,
                };
            }
            default:
                return null;
        }
    }

    async function carryOut(
        db: WriteConnection,
        mapId: string,
        order: Order,
        input: SendInput,
        before: Conversation,
        at: number,
    ): Promise<void> {
        const time = new Date(at).toISOString();

        switch (order.type) {
            case 'create_point':
                if (input.type !== 'location') {
                    throw new Error('A point was created by something that is not a location');
                }

                await points.createPoint(db, {
                    point_id: order.point_id,
                    map_id: mapId,
                    latitude: input.latitude,
                    longitude: input.longitude,
                    time,
                });

                return;
            case 'attach_media':
                if (input.type !== 'media') {
                    throw new Error('A media was attached by something that is not a media');
                }

                await points.attachMedia(db, {point_id: order.point_id, file: input.file, captured_at: time});

                return;
            case 'record_answer': {
                const question = before.bot?.survey_questions.find((candidate) => candidate.id === order.question_id);

                if (question === undefined) {
                    throw new Error(`The conversation answered a question that its bot does not have: ${order.question_id}`);
                }

                await points.recordAnswer(db, {
                    point_id: order.point_id,
                    question_id: order.question_id,
                    question: question.prompt,
                    answer: order.answer,
                    option_number: order.option_number,
                    options: question.kind === 'single_choice' ? question.options : null,
                    answered_at: time,
                });

                return;
            }
            case 'cancel_answers':
                await points.cancelAnswers(db, order.point_id);
                await db.run("UPDATE transcript SET cancelled = 1 WHERE point_id = ? AND kind = 'answer'", [order.point_id]);

                return;
            case 'finish_point':
                await points.finish(db, order.point_id);
        }
    }

    async function send(mapId: string, input: SendInput): Promise<SendOutcome> {
        return storage.transaction(async (db) => {
            const configuration = await maps.configuration(db, mapId);

            if (configuration === null || !configuration.ready) {
                return 'not_ready';
            }

            const before = await loadConversation(db, mapId);
            const result = step(
                before,
                conversationInputOf(input, input.type === 'location' ? newId() : null),
                configuration.bot,
            );
            const at = now();

            const userEntry = await userEntryOf(input, before, result);

            if (userEntry !== null) {
                await addEntry(db, mapId, at, userEntry);
            }

            for (const message of result.bot_says) {
                await addEntry(db, mapId, at, botEntryOf(message, result.conversation));
            }

            for (const order of result.orders) {
                await carryOut(db, mapId, order, input, before, at);
            }

            if (result.conversation !== before) {
                await saveConversation(db, mapId, result.conversation);
            }

            return 'sent';
        });
    }

    async function transcriptOf(db: ReadConnection, mapId: string): Promise<TranscriptEntry[]> {
        const rows = await db.all<TranscriptRow>(
            'SELECT id, kind, cancelled, entry_json FROM transcript WHERE map_id = ? ORDER BY id',
            [mapId],
        );

        return rows.map((row) => {
            const entry = {id: row.id, ...JSON.parse(row.entry_json)} as TranscriptEntry;

            return entry.kind === 'answer' && entry.sender === 'user' ? {...entry, cancelled: row.cancelled === 1} : entry;
        });
    }

    async function view(db: ReadConnection, mapId: string): Promise<ChatView> {
        const configuration = await maps.configuration(db, mapId);

        if (configuration === null) {
            return {status: 'missing', items: [], allowed: []};
        }

        if (!configuration.ready) {
            return {status: 'not_ready', items: [], allowed: []};
        }

        const conversation = await loadConversation(db, mapId);
        const actions = allowed(conversation, configuration.bot);
        const deliveries = await db.all<{point_id: string; server_id: string}>(
            'SELECT point_id, server_id FROM deliveries WHERE map_id = ?',
            [mapId],
        );

        const items = buildTimeline({
            transcript: await transcriptOf(db, mapId),
            points: await points.statuses(db, mapId),
            deliveries,
            history: history.state(mapId),
            online: connectivity.online(),
            options_are_tappable: actions.includes('options'),
        });

        return {status: 'ready', items, allowed: actions};
    }

    async function endConversationOfPoint(db: WriteConnection, mapId: string, pointId: string): Promise<void> {
        const conversation = await loadConversation(db, mapId);

        if (conversation.point_id === pointId) {
            await saveConversation(db, mapId, startConversation());
        }
    }

    points.onEvent(async (db, event) => {
        switch (event.kind) {
            case 'delivered':
                await db.run(
                    `INSERT INTO deliveries (point_id, map_id, server_id, delivered_at) VALUES (?, ?, ?, ?)
                     ON CONFLICT (point_id) DO NOTHING`,
                    [event.point_id, event.map_id, event.server_id, now()],
                );
                history.deliveredOn(event.map_id);

                return;
            case 'point_rejected':
                await endConversationOfPoint(db, event.map_id, event.point_id);

                return;
            case 'survey_closed': {
                const conversation = await loadConversation(db, event.map_id);

                if (conversation.bot !== null && conversation.point_id !== null) {
                    await points.finish(db, conversation.point_id);
                    await saveConversation(db, event.map_id, startConversation());
                }

                await maps.forgetBot(db, event.map_id);
            }
        }
    });

    maps.onEvent(async (db, event) => {
        if (event.kind !== 'bot_gone') {
            return;
        }

        const conversation = await loadConversation(db, event.map_id);

        if (conversation.point_id === null && conversation.step !== 'idle') {
            await saveConversation(db, event.map_id, startConversation());
        }
    });

    function sweepMedia(): Promise<void> {
        return storage.read(async (db) => {
            const rows = await db.all<{entry_json: string}>("SELECT entry_json FROM transcript WHERE kind = 'media'");
            const referenced = new Set(rows.map((row) => (JSON.parse(row.entry_json) as {file: string | null}).file));

            for (const uri of await files.stored()) {
                if (!referenced.has(uri)) {
                    await files.delete(uri);
                }
            }
        });
    }

    function watch(mapId: string, listener: (chat: ChatView) => void): () => void {
        let stopped = false;
        let running = false;
        let again = false;

        async function refresh(): Promise<void> {
            if (running) {
                again = true;

                return;
            }

            running = true;

            try {
                do {
                    again = false;
                    const chat = await storage.read((db) => view(db, mapId));

                    if (!stopped) {
                        listener(chat);
                    }
                } while (again && !stopped);
            } catch (error) {
                log('Showing the chat failed', error);
            } finally {
                running = false;
            }
        }

        const stops = [storage.onCommit(refresh), history.subscribe(refresh), connectivity.subscribe(refresh)];
        void refresh();

        return () => {
            stopped = true;
            stops.forEach((stop) => stop());
        };
    }

    return {
        send,
        view,
        watch,
        open: (mapId) => history.first(mapId),
        loadMore: (mapId) => history.more(mapId),
        close: (mapId) => history.close(mapId),
        retry: (pointId) => storage.transaction((db) => points.retry(db, pointId)),
        dismiss: (mapId, pointId) =>
            storage.transaction(async (db) => {
                await points.remove(db, pointId);
                await db.run('DELETE FROM transcript WHERE point_id = ?', [pointId]);
                await db.run('DELETE FROM deliveries WHERE point_id = ?', [pointId]);
                await endConversationOfPoint(db, mapId, pointId);
            }),
        async prune() {
            const cutoff = now() - KEEP_FOR_MS;

            await storage.transaction(async (db) => {
                await db.run(
                    'DELETE FROM transcript WHERE point_id IN (SELECT point_id FROM deliveries WHERE delivered_at < ?)',
                    [cutoff],
                );
                await db.run('DELETE FROM transcript WHERE point_id IS NULL AND at < ?', [cutoff]);
                await db.run('DELETE FROM deliveries WHERE delivered_at < ?', [cutoff]);
            });
            await sweepMedia();
        },
        sweepMedia,
    };
}
