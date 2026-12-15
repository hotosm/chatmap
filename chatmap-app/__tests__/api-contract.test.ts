import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {createApiClient} from '@/api';

type SchemaObject = {
    $ref?: string;
    properties?: Record<string, unknown>;
    required?: string[];
};

type Operation = {
    parameters?: {name: string; in: string}[];
    requestBody?: {content: Record<string, {schema: SchemaObject}>};
};

type Description = {
    paths: Record<string, Record<string, Operation>>;
    components: {schemas: Record<string, SchemaObject>};
};

type SentRequest = {method: string; path: string; query: string[]; body: string | FormData | undefined};

const description = JSON.parse(readFileSync(join(__dirname, '../../chatmap-api/openapi.json'), 'utf-8')) as Description;

function resolved(schema: SchemaObject): SchemaObject {
    if (schema.$ref === undefined) {
        return schema;
    }

    const found = description.components.schemas[schema.$ref.replace('#/components/schemas/', '')];

    if (found === undefined) {
        throw new Error(`The schema ${schema.$ref} is not described`);
    }

    return found;
}

function operationOf(request: SentRequest): Operation {
    const templates = Object.keys(description.paths).filter((template) => {
        const pattern = template.split('/').map((part) => (part.startsWith('{') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

        return new RegExp(`^${pattern.join('/')}$`).test(request.path);
    });

    expect(templates).toHaveLength(1);

    const operation = description.paths[templates[0]][request.method.toLowerCase()];

    if (operation === undefined) {
        throw new Error(`${request.method} ${templates[0]} is not described`);
    }

    return operation;
}

function expectFieldsOfSchema(fields: string[], schema: SchemaObject): void {
    const described = resolved(schema);
    const known = Object.keys(described.properties ?? {});

    expect(fields.filter((field) => !known.includes(field))).toEqual([]);
    expect((described.required ?? []).filter((field) => !fields.includes(field))).toEqual([]);
}

async function everythingTheClientSends(): Promise<SentRequest[]> {
    const sent: SentRequest[] = [];
    const record = async (
        url: string,
        init: {method: string; body: string | FormData | undefined},
    ): Promise<{status: number; json(): Promise<unknown>}> => {
        const parsed = new URL(url);
        sent.push({method: init.method, path: parsed.pathname, query: [...parsed.searchParams.keys()], body: init.body});

        return {status: 200, json: async () => ({})};
    };

    const client = createApiClient({
        baseUrl: 'https://api.test',
        secret: async () => 'the-secret',
        fetch: record,
        uploadFetch: record,
        openFile: () => new Blob(['photo']),
        reachability: () => undefined,
    });

    await client.health();
    await client.join({token: 'token', nickname: 'Ana'});
    await client.maps();
    await client.createPoint({map_id: 'map-1', latitude: -34.6, longitude: -58.38, time: '2026-05-01T12:00:00Z', message: null});
    await client.attachMedia('point-1', {file: 'file:///photo.jpg', captured_at: '2026-05-01T12:00:00Z'});
    await client.answer('point-1', {
        question_id: 'condition',
        question: 'Condition?',
        answer: 'Bad',
        answered_at: '2026-05-01T12:00:00Z',
        option_number: 2,
        options: ['Good', 'Bad'],
    });
    await client.deleteAnswers('point-1');
    await client.history('map-1', null);
    await client.history('map-1', 'cursor-1');

    const media = await client.mediaSource('media-1');
    sent.push({method: 'GET', path: new URL(media.uri).pathname, query: [], body: undefined});

    return sent;
}

describe('what the client sends, against what the API describes', () => {
    let sent: SentRequest[];

    beforeAll(async () => {
        sent = await everythingTheClientSends();
    });

    it('sends every request to a route and a method the API describes', () => {
        expect(sent).toHaveLength(10);

        sent.forEach((request) => {
            expect(() => operationOf(request)).not.toThrow();
        });
    });

    it('sends only the query parameters the route describes', () => {
        sent.forEach((request) => {
            const declared = (operationOf(request).parameters ?? []).filter((item) => item.in === 'query').map((item) => item.name);

            expect(request.query.filter((name) => !declared.includes(name))).toEqual([]);
        });
    });

    it('sends the body of each JSON request with the fields the API describes, and all it requires', () => {
        const withJson = sent.filter((request) => typeof request.body === 'string');

        expect(withJson).toHaveLength(3);

        withJson.forEach((request) => {
            const content = operationOf(request).requestBody?.content['application/json'];

            if (content === undefined) {
                throw new Error(`${request.method} ${request.path} describes no JSON body`);
            }

            expectFieldsOfSchema(Object.keys(JSON.parse(request.body as string)), content.schema);
        });
    });

    it('sends the form of the media with the fields the API describes, and all it requires', () => {
        const withForm = sent.filter((request) => typeof request.body === 'object');

        expect(withForm).toHaveLength(1);

        const form = withForm[0].body as FormData;
        const content = operationOf(withForm[0]).requestBody?.content['multipart/form-data'];

        if (content === undefined) {
            throw new Error('The media route describes no form');
        }

        expectFieldsOfSchema([...form.keys()], content.schema);
    });
});
