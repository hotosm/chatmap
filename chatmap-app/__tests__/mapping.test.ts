import type {Configuration, MapsEvent} from '@/maps';
import {mapsModule} from '@/maps';
import {createMapping, mappingModule, type Mapping, type SendInput} from '@/mapping';
import type {PointStatus, PointsEvent} from '@/points';
import {createStorage, type Storage, type WriteConnection} from '@/storage';
import type {HistoryState} from '@/history';
import type {Item} from '@/timeline';
import {loadBots} from '../test-support/scenarios';
import {openNodeSqliteDriver} from '../test-support/node-sqlite-driver';

const bots = loadBots();
const WITH_SURVEY = bots['with-survey'];
const DAY_MS = 24 * 60 * 60 * 1000;
const TWO_CHOICES = {
    ...WITH_SURVEY,
    survey_questions: [
        ...WITH_SURVEY.survey_questions.slice(0, 1),
        {
            id: 'visibility',
            kind: 'single_choice' as const,
            prompt: 'Is it visible?',
            error_message: 'Pick a number from the list',
            options: ['Yes', 'No'],
        },
    ],
};

type PointsCall = {name: string; args: Record<string, unknown>};

type Harness = {
    storage: Storage;
    mapping: Mapping;
    pointsCalls: PointsCall[];
    pointStatuses: {current: PointStatus[]};
    pointsFailure: {on: string | null};
    emitPoints(event: PointsEvent): Promise<void>;
    emitMaps(event: MapsEvent): Promise<void>;
    configuration: {current: Configuration | null};
    forgotten: string[];
    history: {
        state: {current: HistoryState};
        calls: string[];
        emit(): void;
    };
    online: {value: boolean; emit(): void};
    stored: Set<string>;
    clock: {value: number};
};

const NO_HISTORY: HistoryState = {points: [], status: 'ready', has_more: false};

async function startHarness(options: {bot?: 'with-survey' | 'without-survey' | null} = {}): Promise<Harness> {
    const storage = await createStorage(openNodeSqliteDriver(), [mapsModule(), mappingModule()]);
    const clock = {value: Date.parse('2026-05-01T12:00:00Z')};
    const pointsCalls: PointsCall[] = [];
    const pointStatuses = {current: [] as PointStatus[]};
    const pointsFailure = {on: null as string | null};
    const pointsListeners = new Set<(db: WriteConnection, event: PointsEvent) => Promise<void>>();
    const mapsListeners = new Set<(db: WriteConnection, event: MapsEvent) => Promise<void>>();
    const configuration: Harness['configuration'] = {
        current: {ready: true, bot: options.bot === undefined ? WITH_SURVEY : options.bot === null ? null : bots[options.bot]},
    };
    const forgotten: string[] = [];
    const stored = new Set<string>();
    let copies = 0;
    let ids = 0;
    const historyListeners = new Set<() => void>();
    const historyState = {current: NO_HISTORY};
    const historyCalls: string[] = [];
    const onlineListeners = new Set<() => void>();
    const online = {
        value: true,
        emit() {
            onlineListeners.forEach((listener) => listener());
        },
    };

    const record = async (name: string, args: Record<string, unknown>) => {
        if (pointsFailure.on === name) {
            throw new Error(`${name} failed`);
        }

        pointsCalls.push({name, args});
    };

    const mapping = createMapping({
        storage,
        points: {
            createPoint: async (_db, location) => record('createPoint', location),
            attachMedia: async (_db, media) => record('attachMedia', media),
            recordAnswer: async (_db, answer) => record('recordAnswer', answer),
            cancelAnswers: async (_db, pointId) => record('cancelAnswers', {pointId}),
            finish: async (_db, pointId) => record('finish', {pointId}),
            retry: async (_db, pointId) => record('retry', {pointId}),
            remove: async (_db, pointId) => record('remove', {pointId}),
            statuses: async () => pointStatuses.current,
            onEvent: (listener) => {
                pointsListeners.add(listener);

                return () => pointsListeners.delete(listener);
            },
        },
        maps: {
            configuration: async () => configuration.current,
            forgetBot: async (_db, mapId) => {
                forgotten.push(mapId);
            },
            onEvent: (listener) => {
                mapsListeners.add(listener);

                return () => mapsListeners.delete(listener);
            },
        },
        history: {
            first: async (mapId) => {
                historyCalls.push(`first ${mapId}`);
            },
            more: async (mapId) => {
                historyCalls.push(`more ${mapId}`);
            },
            close: (mapId) => {
                historyCalls.push(`close ${mapId}`);
            },
            deliveredOn: (mapId) => {
                historyCalls.push(`deliveredOn ${mapId}`);
            },
            state: () => historyState.current,
            subscribe: (listener) => {
                historyListeners.add(listener);

                return () => historyListeners.delete(listener);
            },
        },
        connectivity: {
            online: () => online.value,
            subscribe: (listener) => {
                onlineListeners.add(listener);

                return () => onlineListeners.delete(listener);
            },
        },
        files: {
            keep: async (uri) => {
                copies += 1;
                const kept = `kept://${copies}`;
                stored.add(kept);

                return kept;
            },
            stored: async () => [...stored],
            delete: async (uri) => {
                stored.delete(uri);
            },
        },
        now: () => clock.value,
        newId: () => {
            ids += 1;

            return `point-${ids}`;
        },
        log: () => undefined,
    });

    await storage.transaction(async (db) => {
        await db.run('INSERT INTO maps (map_id, nickname, position) VALUES (?, ?, ?)', ['map-1', 'Ana', 0]);
        await db.run('INSERT INTO maps (map_id, nickname, position) VALUES (?, ?, ?)', ['map-2', 'Ana', 1]);
    });

    return {
        storage,
        mapping,
        pointsCalls,
        pointStatuses,
        pointsFailure,
        emitPoints: (event) =>
            storage.transaction(async (db) => {
                for (const listener of [...pointsListeners]) {
                    await listener(db, event);
                }
            }),
        emitMaps: (event) =>
            storage.transaction(async (db) => {
                for (const listener of [...mapsListeners]) {
                    await listener(db, event);
                }
            }),
        configuration,
        forgotten,
        history: {
            state: historyState,
            calls: historyCalls,
            emit() {
                historyListeners.forEach((listener) => listener());
            },
        },
        online,
        stored,
        clock,
    };
}

const text = (value: string): SendInput => ({type: 'text', text: value});
const location: SendInput = {type: 'location', latitude: -34.6, longitude: -58.38};
const photo = (file = 'file:///photo.jpg'): SendInput => ({type: 'media', media: 'photo', file});
const skipMedia: SendInput = {type: 'skip_media'};
const tap = (questionId: string, optionNumber: number): SendInput => ({
    type: 'choose_option',
    question_id: questionId,
    option_number: optionNumber,
});

async function send(harness: Harness, input: SendInput, mapId = 'map-1') {
    return harness.mapping.send(mapId, input);
}

async function itemsOf(harness: Harness, mapId = 'map-1'): Promise<Item[]> {
    return (await harness.storage.read((db) => harness.mapping.view(db, mapId))).items;
}

async function viewOf(harness: Harness, mapId = 'map-1') {
    return harness.storage.read((db) => harness.mapping.view(db, mapId));
}

function summary(items: Item[]): string[] {
    return items.map((item) => {
        switch (item.kind) {
            case 'bot_text':
            case 'user_text':
                return `${item.kind}: ${item.text}`;
            case 'bot_question':
                return `bot_question: ${item.question_id}`;
            case 'bot_recovery':
                return `bot_recovery: ${item.text}`;
            case 'user_answer':
                return `user_answer: ${item.text}`;
            case 'user_location':
                return `user_location: ${item.mark.state}`;
            case 'user_media':
                return `user_media: ${item.mark.state}`;
            case 'notice':
                return `notice: ${item.notice}`;
        }
    });
}

function callsNamed(harness: Harness, name: string) {
    return harness.pointsCalls.filter((call) => call.name === name).map((call) => call.args);
}

async function conversationOf(harness: Harness, mapId = 'map-1') {
    const row = await harness.storage.read((db) =>
        db.first<{state_json: string}>('SELECT state_json FROM conversations WHERE map_id = ?', [mapId]),
    );

    return row === null ? null : JSON.parse(row.state_json);
}

async function reachSurvey(harness: Harness) {
    await send(harness, text('hello'));
    await send(harness, location);
    await send(harness, photo());
}

describe('a conversation with a bot', () => {
    it('starts with any text: the bot greets and asks for the location', async () => {
        const harness = await startHarness();

        expect(await send(harness, text('hello'))).toBe('sent');

        expect(summary(await itemsOf(harness))).toEqual([
            'user_text: hello',
            'bot_text: Welcome',
            'bot_text: Send your location',
        ]);
    });

    it('goes through the whole path, and every part reaches Points as it should', async () => {
        const harness = await startHarness();

        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, photo('file:///photo.jpg'));
        await send(harness, tap('condition', 2));
        await send(harness, text('near the river'));

        expect(callsNamed(harness, 'createPoint')).toEqual([
            {
                point_id: 'point-1',
                map_id: 'map-1',
                latitude: -34.6,
                longitude: -58.38,
                time: '2026-05-01T12:00:00.000Z',
            },
        ]);
        expect(callsNamed(harness, 'attachMedia')).toEqual([
            {point_id: 'point-1', file: 'file:///photo.jpg', captured_at: '2026-05-01T12:00:00.000Z'},
        ]);
        expect(callsNamed(harness, 'recordAnswer')).toEqual([
            {
                point_id: 'point-1',
                question_id: 'condition',
                question: 'Condition of the place?',
                answer: 'Bad',
                option_number: 2,
                options: ['Good', 'Bad', 'Unknown'],
                answered_at: '2026-05-01T12:00:00.000Z',
            },
            {
                point_id: 'point-1',
                question_id: 'comment',
                question: 'Any comment?',
                answer: 'near the river',
                option_number: null,
                options: null,
                answered_at: '2026-05-01T12:00:00.000Z',
            },
        ]);
        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('records the time of each thing when it was sent', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));

        harness.clock.value += 60000;
        await send(harness, location);

        expect(callsNamed(harness, 'createPoint')[0].time).toBe('2026-05-01T12:01:00.000Z');
    });

    it('shows each message of the path in order, with the question and its place', async () => {
        const harness = await startHarness();
        harness.pointStatuses.current = [
            {
                point_id: 'point-1',
                server_id: null,
                location: {state: 'waiting'},
                media: {file: 'stored://photo', state: {state: 'waiting'}},
                answers: [{question_id: 'condition', state: {state: 'waiting'}}],
            },
        ];

        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, photo());
        await send(harness, text('2'));

        expect(summary(await itemsOf(harness))).toEqual([
            'user_text: hello',
            'bot_text: Welcome',
            'bot_text: Send your location',
            'user_location: waiting',
            'bot_text: Send a photo, video or audio',
            'user_media: waiting',
            'bot_question: condition',
            'user_answer: 2. Bad',
            'bot_question: comment',
        ]);
    });

    it('gives each message of the mapper the time at which it was sent', async () => {
        const harness = await startHarness();
        const start = harness.clock.value;

        await send(harness, text('hello'));
        harness.clock.value = start + 60000;
        await send(harness, location);
        harness.clock.value = start + 120000;
        await send(harness, photo());

        const items = await itemsOf(harness);
        const times = items.map((item) => (item.kind === 'user_text' || item.kind === 'user_location' || item.kind === 'user_media' ? item.time : null));

        expect(times).toEqual([start, null, null, start + 60000, null, start + 120000, null]);
    });

    it('writes an answer typed or tapped the same way, and a free text as it was typed', async () => {
        const harness = await startHarness();
        await reachSurvey(harness);

        await send(harness, tap('condition', 3));
        await send(harness, text('  by the bridge '));

        const answers = (await itemsOf(harness)).filter((item) => item.kind === 'user_answer');
        expect(answers.map((item) => item.text)).toEqual(['3. Unknown', '  by the bridge ']);
    });

    it('marks the option chosen in the question, and lets tap only the one that waits', async () => {
        const harness = await startHarness();
        await reachSurvey(harness);

        const items = await itemsOf(harness);
        expect(items.filter((item) => item.kind === 'bot_question')).toMatchObject([
            {question_id: 'condition', chosen_option_number: null, tappable: true},
        ]);

        await send(harness, text('2'));
        const after = await itemsOf(harness);
        expect(after.filter((item) => item.kind === 'bot_question')).toMatchObject([
            {question_id: 'condition', chosen_option_number: 2, tappable: false},
            {question_id: 'comment', tappable: false},
        ]);
    });

    it('ignores a text that has only spaces, and records nothing', async () => {
        const harness = await startHarness();

        await send(harness, text('   '));

        expect(await itemsOf(harness)).toEqual([]);
        expect(await conversationOf(harness)).toBeNull();
    });

    it('answers a second tap on the same question only once', async () => {
        const harness = await startHarness();
        await reachSurvey(harness);

        await send(harness, tap('condition', 2));
        await send(harness, tap('condition', 3));

        expect(callsNamed(harness, 'recordAnswer')).toHaveLength(1);
    });

    it('shows nothing for "continue without media", and goes on with the questions', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        await send(harness, skipMedia);

        expect(callsNamed(harness, 'attachMedia')).toEqual([]);
        expect(summary(await itemsOf(harness)).slice(-2)).toEqual(['bot_text: Send a photo, video or audio', 'bot_question: condition']);
    });

    it('finishes the point when the bot has no survey, after the media', async () => {
        const harness = await startHarness({bot: 'without-survey'});

        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, photo());

        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
    });
});

describe('what the bot did not use', () => {
    it('marks a location sent before the start as not saved, and makes no point', async () => {
        const harness = await startHarness();

        await send(harness, location);

        expect(summary(await itemsOf(harness))).toEqual([
            'user_location: not_saved',
            'bot_text: Welcome',
            'bot_text: Send your location',
        ]);
        expect(callsNamed(harness, 'createPoint')).toEqual([]);
    });

    it('keeps its own copy of a media that was not used, and shows it', async () => {
        const harness = await startHarness();

        await send(harness, photo('file:///unused.jpg'));

        const [media] = (await itemsOf(harness)).filter((item) => item.kind === 'user_media');
        expect(media).toMatchObject({mark: {state: 'not_saved'}, source: {from: 'file', file: 'kept://1'}});
        expect(callsNamed(harness, 'attachMedia')).toEqual([]);
    });

    it('does not keep a copy of the media that Points takes', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        await send(harness, photo());

        expect(harness.stored.size).toBe(0);
    });

    it('marks a media sent where a location was asked as not saved, and counts a mistake', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));

        await send(harness, photo());

        expect(summary(await itemsOf(harness)).slice(-3)).toEqual([
            'user_media: not_saved',
            'bot_text: That is not a location',
            'bot_text: Send your location',
        ]);
    });
});

describe('too many mistakes', () => {
    async function reachRecovery(harness: Harness) {
        await reachSurvey(harness);

        for (let attempt = 0; attempt < 4; attempt += 1) {
            await send(harness, text('9'));
        }
    }

    it('offers to cancel or to restart, and shows the option typed as a message of the mapper', async () => {
        const harness = await startHarness();
        await reachRecovery(harness);

        await send(harness, text('1'));

        const items = await itemsOf(harness);
        expect(items.at(-1)).toMatchObject({kind: 'user_text', text: '1. Cancel'});
        expect(items.filter((item) => item.kind === 'bot_recovery')).toMatchObject([
            {text: 'Too many mistakes', options: ['Cancel', 'Start again'], chosen_option_number: 1, tappable: false},
        ]);
    });

    it('shows the option tapped the same way', async () => {
        const harness = await startHarness();
        await reachRecovery(harness);

        await send(harness, {type: 'choose_recovery_option', option_number: 2});

        expect((await itemsOf(harness)).at(-3)).toMatchObject({kind: 'user_text', text: '2. Start again'});
    });

    it('lets tap the options of the recovery while it waits', async () => {
        const harness = await startHarness();
        await reachRecovery(harness);

        const recovery = (await itemsOf(harness)).filter((item) => item.kind === 'bot_recovery');

        expect(recovery).toMatchObject([{tappable: true, chosen_option_number: null}]);
    });

    it('cancelling asks Points to delete the answers and finishes the point', async () => {
        const harness = await startHarness();
        await reachRecovery(harness);

        await send(harness, text('1'));

        expect(callsNamed(harness, 'cancelAnswers')).toEqual([{pointId: 'point-1'}]);
        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('cancelling leaves the answers already given with no mark', async () => {
        const harness = await startHarness();
        harness.configuration.current = {ready: true, bot: TWO_CHOICES};
        await reachSurvey(harness);
        await send(harness, tap('condition', 2));
        for (let attempt = 0; attempt < 4; attempt += 1) {
            await send(harness, text('9'));
        }
        harness.pointStatuses.current = [
            {
                point_id: 'point-1',
                server_id: 'server-1',
                location: {state: 'sent'},
                media: {file: 'stored://photo', state: {state: 'sent'}},
                answers: [{question_id: 'condition', state: {state: 'sent'}}],
            },
        ];
        const before = (await itemsOf(harness)).filter((item) => item.kind === 'user_answer');
        expect(before).toMatchObject([{text: '2. Bad', mark: {state: 'sent'}}]);

        await send(harness, text('1'));

        const after = (await itemsOf(harness)).filter((item) => item.kind === 'user_answer');
        expect(after).toMatchObject([{text: '2. Bad', mark: {state: 'none'}}]);
    });

    it('cancelling leaves the answers of the other points as they were', async () => {
        const harness = await startHarness();
        harness.configuration.current = {ready: true, bot: TWO_CHOICES};
        await reachSurvey(harness);
        await send(harness, tap('condition', 1));
        await send(harness, tap('visibility', 1));
        await reachSurvey(harness);
        await send(harness, tap('condition', 2));
        for (let attempt = 0; attempt < 4; attempt += 1) {
            await send(harness, text('9'));
        }
        const sentAnswer = (pointId: string) => ({
            point_id: pointId,
            server_id: `server-of-${pointId}`,
            location: {state: 'sent'} as const,
            media: null,
            answers: [{question_id: 'condition', state: {state: 'sent'} as const}],
        });
        harness.pointStatuses.current = [sentAnswer('point-1'), sentAnswer('point-2')];

        await send(harness, text('1'));

        const answers = (await itemsOf(harness)).filter((item) => item.kind === 'user_answer');
        expect(answers.map((item) => [item.text, item.mark.state])).toEqual([
            ['1. Good', 'sent'],
            ['1. Yes', 'none'],
            ['2. Bad', 'none'],
        ]);
    });

    it('restarting finishes the earlier point and starts the bot again with the new configuration', async () => {
        const harness = await startHarness();
        await reachRecovery(harness);
        harness.configuration.current = {ready: true, bot: {...WITH_SURVEY, start: 'Welcome back'}};

        await send(harness, text('2'));

        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
        expect(summary(await itemsOf(harness)).slice(-2)).toEqual(['bot_text: Welcome back', 'bot_text: Send your location']);
    });
});

describe('a map without a bot', () => {
    it('makes the point with the location, and finishes it with the media, with no messages', async () => {
        const harness = await startHarness({bot: null});

        await send(harness, location);
        await send(harness, photo());

        expect(callsNamed(harness, 'createPoint')).toHaveLength(1);
        expect(callsNamed(harness, 'attachMedia')).toHaveLength(1);
        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
        expect(summary(await itemsOf(harness))).toEqual(['user_location: none', 'user_media: none']);
        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('finishes the point when the mapper continues without media', async () => {
        const harness = await startHarness({bot: null});
        await send(harness, location);

        await send(harness, skipMedia);

        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
    });

    it('records nothing for what a map without a bot cannot take', async () => {
        const harness = await startHarness({bot: null});

        await send(harness, text('hello'));
        await send(harness, photo());

        expect(await itemsOf(harness)).toEqual([]);
    });
});

describe('a map that is not ready', () => {
    it('takes nothing, and shows nothing, until its configuration is there', async () => {
        const harness = await startHarness();
        harness.configuration.current = {ready: false};

        expect(await send(harness, text('hello'))).toBe('not_ready');
        expect(await viewOf(harness)).toEqual({status: 'not_ready', items: [], allowed: []});
        expect(await conversationOf(harness)).toBeNull();
    });

    it('is missing, and takes nothing, when the map is not there', async () => {
        const harness = await startHarness();
        harness.configuration.current = null;

        expect(await send(harness, text('hello'))).toBe('not_ready');
        expect(await viewOf(harness)).toEqual({status: 'missing', items: [], allowed: []});
    });
});

describe('what the screen may offer', () => {
    it('follows the step of the conversation and the bot', async () => {
        const harness = await startHarness();

        expect((await viewOf(harness)).allowed.sort()).toEqual(['location', 'media', 'text']);

        await send(harness, text('hello'));
        await send(harness, location);
        expect((await viewOf(harness)).allowed.sort()).toEqual(['location', 'media', 'skip_media', 'text']);

        await send(harness, skipMedia);
        expect((await viewOf(harness)).allowed.sort()).toEqual(['location', 'media', 'options', 'text']);
    });

    it('is only the location for a map without a bot', async () => {
        const harness = await startHarness({bot: null});

        expect((await viewOf(harness)).allowed).toEqual(['location']);
    });
});

describe('the conversation is kept', () => {
    it('carries on from the same step after the app is closed and opened again', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        const before = await conversationOf(harness);

        expect(before).toMatchObject({step: 'waiting_media', point_id: 'point-1'});
        expect(summary(await itemsOf(harness))).toHaveLength(5);
    });

    it('keeps each map with its own conversation', async () => {
        const harness = await startHarness();

        await send(harness, text('hello'), 'map-1');

        expect(summary(await itemsOf(harness, 'map-2'))).toEqual([]);
        expect(await conversationOf(harness, 'map-2')).toBeNull();
    });

    it('keeps the configuration the conversation started with, when the owner changes the bot', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        harness.configuration.current = {ready: true, bot: {...WITH_SURVEY, media: {prompt: 'New prompt', error_message: 'x'}}};
        await send(harness, text('not a media'));

        expect(summary(await itemsOf(harness)).slice(-2)).toEqual([
            'bot_text: That is not a photo, video or audio',
            'bot_text: Send a photo, video or audio',
        ]);
    });

    it('is lost, with everything of the map, when the map is deleted', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, photo());

        await harness.storage.transaction((db) => db.run('DELETE FROM maps WHERE map_id = ?', ['map-1']));

        expect(await harness.storage.read((db) => db.all('SELECT id FROM transcript'))).toEqual([]);
        expect(await conversationOf(harness)).toBeNull();
    });
});

describe('everything or nothing', () => {
    it('saves nothing of an input when Points fails in the middle of it', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        harness.pointsFailure.on = 'createPoint';

        await expect(send(harness, location)).rejects.toThrow('createPoint failed');

        expect((await conversationOf(harness)).step).toBe('waiting_location');
        expect(summary(await itemsOf(harness))).toHaveLength(3);
    });

    it('sweeps the copy of an unused media whose input failed', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        harness.pointsFailure.on = 'createPoint';

        await send(harness, photo('file:///unused.jpg')).catch(() => undefined);
        harness.stored.add('kept://orphan');
        await harness.mapping.sweepMedia();

        expect([...harness.stored].sort()).toEqual(['kept://1']);
    });
});

describe('what Points tells', () => {
    it('keeps the server id of a delivered point and when it was delivered, and has History look again', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);
        harness.history.state.current = {
            points: [
                {server_id: 'server-1', time: 1000, latitude: 0, longitude: 0, media: null, answers: []},
                {server_id: 'server-2', time: 500, latitude: 0, longitude: 0, media: null, answers: []},
            ],
            status: 'ready',
            has_more: false,
        };

        await harness.emitPoints({kind: 'delivered', point_id: 'point-1', map_id: 'map-1', server_id: 'server-1'});

        const deliveries = await harness.storage.read((db) => db.all('SELECT point_id, server_id, delivered_at FROM deliveries'));
        expect(deliveries).toEqual([{point_id: 'point-1', server_id: 'server-1', delivered_at: harness.clock.value}]);
        expect(harness.history.calls).toContain('deliveredOn map-1');
        const keys = (await itemsOf(harness)).map((item) => item.key);
        expect(keys).not.toContain('history:server-1:location');
        expect(keys).toContain('history:server-2:location');
    });

    it('shows the parts of a delivered point as sent, with the copy of the server for its media', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, photo());
        harness.history.state.current = {
            points: [
                {
                    server_id: 'server-1',
                    time: 1000,
                    latitude: 0,
                    longitude: 0,
                    media: {id: 'media-1', kind: 'photo'},
                    answers: [],
                },
            ],
            status: 'ready',
            has_more: false,
        };

        await harness.emitPoints({kind: 'delivered', point_id: 'point-1', map_id: 'map-1', server_id: 'server-1'});

        const media = (await itemsOf(harness)).filter((item) => item.kind === 'user_media');
        expect(media).toMatchObject([{mark: {state: 'sent'}, source: {from: 'server', media_id: 'media-1'}}]);
    });

    it('ends the conversation of a point that the server rejected, and not the one of another point', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        await harness.emitPoints({kind: 'point_rejected', point_id: 'another-point', map_id: 'map-1', reason: 'not_authorized'});
        expect((await conversationOf(harness)).step).toBe('waiting_media');

        await harness.emitPoints({kind: 'point_rejected', point_id: 'point-1', map_id: 'map-1', reason: 'not_authorized'});
        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('does not let tap the options of a question whose survey was ended', async () => {
        const harness = await startHarness();
        await reachSurvey(harness);
        expect((await itemsOf(harness)).filter((item) => item.kind === 'bot_question')).toMatchObject([{tappable: true}]);

        await harness.emitPoints({kind: 'survey_closed', point_id: 'point-1', map_id: 'map-1'});

        expect((await itemsOf(harness)).filter((item) => item.kind === 'bot_question')).toMatchObject([{tappable: false}]);
    });

    it('ends the survey in progress, finishes its point, and forgets the bot, when the survey was turned off', async () => {
        const harness = await startHarness();
        await reachSurvey(harness);

        await harness.emitPoints({kind: 'survey_closed', point_id: 'point-1', map_id: 'map-1'});

        expect((await conversationOf(harness)).step).toBe('idle');
        expect(callsNamed(harness, 'finish')).toEqual([{pointId: 'point-1'}]);
        expect(harness.forgotten).toEqual(['map-1']);
    });

    it('forgets the bot even when no survey was in progress', async () => {
        const harness = await startHarness();

        await harness.emitPoints({kind: 'survey_closed', point_id: 'point-9', map_id: 'map-1'});

        expect(harness.forgotten).toEqual(['map-1']);
        expect(callsNamed(harness, 'finish')).toEqual([]);
    });
});

describe('what Maps tells', () => {
    it('drops a conversation whose point does not exist yet when the bot was turned off', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));

        await harness.emitMaps({kind: 'bot_gone', map_id: 'map-1'});

        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('keeps a conversation that has its point', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        await harness.emitMaps({kind: 'bot_gone', map_id: 'map-1'});

        expect((await conversationOf(harness)).step).toBe('waiting_media');
    });
});

describe('retrying and discarding', () => {
    it('sends a point again when the mapper retries', async () => {
        const harness = await startHarness();

        await harness.mapping.retry('point-1');

        expect(callsNamed(harness, 'retry')).toEqual([{pointId: 'point-1'}]);
    });

    it('removes the point and its messages, and ends the conversation when it was the one in progress', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, text('not a media'));

        await harness.mapping.dismiss('map-1', 'point-1');

        expect(callsNamed(harness, 'remove')).toEqual([{pointId: 'point-1'}]);
        expect(summary(await itemsOf(harness))).toEqual([
            'user_text: hello',
            'bot_text: Welcome',
            'bot_text: Send your location',
            'bot_text: Send a photo, video or audio',
            'user_text: not a media',
            'bot_text: That is not a photo, video or audio',
            'bot_text: Send a photo, video or audio',
        ]);
        expect((await conversationOf(harness)).step).toBe('idle');
    });

    it('keeps the conversation when the point removed is another one', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);

        await harness.mapping.dismiss('map-1', 'another-point');

        expect((await conversationOf(harness)).step).toBe('waiting_media');
    });

    it('forgets that it was delivered', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);
        await harness.emitPoints({kind: 'delivered', point_id: 'point-1', map_id: 'map-1', server_id: 'server-1'});

        await harness.mapping.dismiss('map-1', 'point-1');

        expect(await harness.storage.read((db) => db.all('SELECT point_id FROM deliveries'))).toEqual([]);
    });
});

describe('the messages that are old', () => {
    async function deliveredPointDaysAgo(harness: Harness, days: number) {
        await send(harness, text('hello'));
        await send(harness, location);
        await send(harness, photo());
        await harness.emitPoints({kind: 'delivered', point_id: 'point-1', map_id: 'map-1', server_id: 'server-1'});
        harness.clock.value += days * DAY_MS;
    }

    it('deletes the conversation of a point 30 days after it was delivered, with its delivery', async () => {
        const harness = await startHarness();
        await deliveredPointDaysAgo(harness, 31);

        await harness.mapping.prune();

        expect(await itemsOf(harness)).toEqual([]);
        expect(await harness.storage.read((db) => db.all('SELECT point_id FROM deliveries'))).toEqual([]);
    });

    it('keeps it before the 30 days', async () => {
        const harness = await startHarness();
        await deliveredPointDaysAgo(harness, 29);

        await harness.mapping.prune();

        expect((await itemsOf(harness)).length).toBeGreaterThan(0);
        expect(await harness.storage.read((db) => db.all('SELECT point_id FROM deliveries'))).toHaveLength(1);
    });

    it('deletes after 30 days the messages that belong to no point, and the copy of the media that was not used', async () => {
        const harness = await startHarness();
        await send(harness, photo('file:///unused.jpg'));
        harness.clock.value += 31 * DAY_MS;

        await harness.mapping.prune();

        expect(await itemsOf(harness)).toEqual([]);
        expect(harness.stored.size).toBe(0);
    });

    it('keeps what belongs to a point that is not delivered, however old', async () => {
        const harness = await startHarness();
        await send(harness, text('hello'));
        await send(harness, location);
        harness.clock.value += 90 * DAY_MS;

        await harness.mapping.prune();

        expect((await itemsOf(harness)).map((item) => item.kind)).toContain('user_location');
    });

    it('keeps the messages of other maps and of points not delivered while it deletes the old ones', async () => {
        const harness = await startHarness();
        await deliveredPointDaysAgo(harness, 31);
        await send(harness, text('hello again'), 'map-2');

        await harness.mapping.prune();

        expect(summary(await itemsOf(harness, 'map-2'))).toContain('user_text: hello again');
    });
});

describe('the chat as the screen sees it', () => {
    it('shows the notice that there is no history offline when there is nothing else', async () => {
        const harness = await startHarness();
        harness.online.value = false;

        expect(summary(await itemsOf(harness))).toEqual(['notice: history_offline']);
    });

    it('shows the history of the server before the conversation', async () => {
        const harness = await startHarness();
        harness.history.state.current = {
            points: [{server_id: 'server-9', time: 1000, latitude: 0, longitude: 0, media: null, answers: []}],
            status: 'ready',
            has_more: true,
        };
        await send(harness, text('hello'));

        expect(summary(await itemsOf(harness))).toEqual([
            'notice: load_more',
            'user_location: sent',
            'user_text: hello',
            'bot_text: Welcome',
            'bot_text: Send your location',
        ]);
    });

    it('asks History for the chat when it is opened, for more when asked, and lets go of it when it is closed', async () => {
        const harness = await startHarness();

        await harness.mapping.open('map-1');
        await harness.mapping.loadMore('map-1');
        harness.mapping.close('map-1');

        expect(harness.history.calls).toEqual(['first map-1', 'more map-1', 'close map-1']);
    });
});

describe('watching a chat', () => {
    async function flush() {
        for (let turn = 0; turn < 10; turn += 1) {
            await Promise.resolve();
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    it('gives the chat at once, and again after each input', async () => {
        const harness = await startHarness();
        const views: Item[][] = [];

        const stop = harness.mapping.watch('map-1', (view) => views.push(view.items));
        await flush();
        expect(views).toHaveLength(1);

        await send(harness, text('hello'));
        await flush();
        expect(views.at(-1)?.map((item) => item.kind)).toEqual(['user_text', 'bot_text', 'bot_text']);

        stop();
    });

    it('gives the chat again when the history or the connection changes', async () => {
        const harness = await startHarness();
        const listener = jest.fn();
        const stop = harness.mapping.watch('map-1', listener);
        await flush();
        listener.mockClear();

        harness.history.emit();
        await flush();
        expect(listener).toHaveBeenCalledTimes(1);

        harness.online.emit();
        await flush();
        expect(listener).toHaveBeenCalledTimes(2);

        stop();
    });

    it('does not give a chat that was being put together when it was stopped', async () => {
        const harness = await startHarness();
        const listener = jest.fn();
        const stop = harness.mapping.watch('map-1', listener);
        await flush();

        await send(harness, text('hello'));
        listener.mockClear();
        stop();
        await flush();

        expect(listener).not.toHaveBeenCalled();
    });

    it('stops giving the chat after it is stopped', async () => {
        const harness = await startHarness();
        const listener = jest.fn();
        const stop = harness.mapping.watch('map-1', listener);
        await flush();
        stop();
        listener.mockClear();

        await send(harness, text('hello'));
        harness.history.emit();
        await flush();

        expect(listener).not.toHaveBeenCalled();
    });
});
