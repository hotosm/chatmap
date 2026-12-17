import type {MediaKind} from '@/conversation';

import type {components} from './schema';
import type {ContributedMap, HistoryPage, JoinedMap, ServerPoint} from './types';

type Schemas = components['schemas'];

export class UnexpectedBody extends Error {}

function record<Schema>(value: unknown, what: string): Schema {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new UnexpectedBody(`${what} is not an object`);
    }

    return value as Schema;
}

function text(value: string, what: string): string {
    if (typeof value !== 'string') {
        throw new UnexpectedBody(`${what} is not a text`);
    }

    return value;
}

function number(value: number, what: string): number {
    if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new UnexpectedBody(`${what} is not a number`);
    }

    return value;
}

function list<Item>(value: Item[], what: string): Item[] {
    if (!Array.isArray(value)) {
        throw new UnexpectedBody(`${what} is not a list`);
    }

    return value;
}

function orNull<Present, T>(value: Present | null | undefined, read: (present: Present) => T): T | null {
    return value === null || value === undefined ? null : read(value);
}

function mediaKindOf(contentType: string): MediaKind {
    if (contentType.startsWith('image/')) {
        return 'photo';
    }

    if (contentType.startsWith('video/')) {
        return 'video';
    }

    if (contentType.startsWith('audio/')) {
        return 'audio';
    }

    throw new UnexpectedBody(`The type of content ${contentType} is neither a photo, a video nor an audio`);
}

export function readJoinedMap(body: unknown, status: number): JoinedMap {
    const fields = record<Schemas['JoinResponse']>(body, 'The answer');

    return {created: status === 201, map_id: text(fields.map_id, 'map_id'), map_name: text(fields.map_name, 'map_name')};
}

export function readMaps(body: unknown): ContributedMap[] {
    const maps = list(record<Schemas['MapsResponse']>(body, 'The answer').maps, 'maps');

    return maps.flatMap((item): ContributedMap[] => {
        const fields = record<Schemas['MapResponse']>(item, 'A map');

        if (fields.role !== 'contributor' || typeof fields.nickname !== 'string') {
            return [];
        }

        return [
            {
                map_id: text(fields.map_id, 'map_id'),
                map_name: orNull(fields.map_name, (name) => text(name, 'map_name')),
                nickname: fields.nickname,
                bot: orNull(fields.bot, (bot) => record<Schemas['AppBot']>(bot, 'bot')),
            },
        ];
    });
}

export function readCreatedPoint(body: unknown, status: number): {id: string; created: boolean} {
    return {id: text(record<Schemas['CreatePointResponse']>(body, 'The answer').id, 'id'), created: status === 201};
}

function readServerPoint(item: unknown): ServerPoint {
    const fields = record<Schemas['HistoryPointResponse']>(item, 'A point');
    const time = Date.parse(text(fields.time, 'time'));

    if (Number.isNaN(time)) {
        throw new UnexpectedBody('time is not a date');
    }

    return {
        server_id: text(fields.id, 'id'),
        time,
        latitude: number(fields.latitude, 'latitude'),
        longitude: number(fields.longitude, 'longitude'),
        media: orNull(fields.media, (media) => {
            const mediaFields = record<Schemas['MediaResponse']>(media, 'media');

            return {id: text(mediaFields.id, 'media id'), kind: mediaKindOf(text(mediaFields.content_type, 'content_type'))};
        }),
        answers: list(fields.survey_answers ?? [], 'survey_answers').map((answerItem) => {
            const answer = record<Schemas['HistoryPointSurveyAnswer']>(answerItem, 'An answer');

            return {
                question: text(answer.question, 'question'),
                answer: text(answer.answer, 'answer'),
                option_number: orNull(answer.option_number, (value) => number(value, 'option_number')),
                options: orNull(answer.options, (options) => list(options, 'options').map((option) => text(option, 'option'))),
            };
        }),
    };
}

export function readHistoryPage(body: unknown): HistoryPage {
    const fields = record<Schemas['HistoryResponse']>(body, 'The answer');

    return {
        points: list(fields.points, 'points').map(readServerPoint),
        next: orNull(fields.next, (cursor) => text(cursor, 'next')),
    };
}
