import type {HttpResponse} from '@/api';
import type {Bot} from '@/conversation';

type ServerMap = {map_id: string; map_name: string; nickname: string; bot: Bot | null};

type ServerPoint = {
    id: string;
    map_id: string;
    latitude: number;
    longitude: number;
    time: string;
    media: {id: string; content_type: string; size: number; captured_at: string | null; url: string} | null;
    answers: {
        question_id: string;
        question: string;
        answer: string;
        answered_at: string | null;
        option_number: number | null;
        options: string[] | null;
    }[];
};

type Failure = {status: number; code?: string};

export type FakeServer = {
    maps: ServerMap[];
    points: ServerPoint[];
    invitations: Map<string, {map_id: string; map_name: string; bot: Bot | null}>;
    down: {value: boolean};
    hold: {current: Promise<void> | null};
    failures: {
        createPoint: Failure | null;
        attachMedia: Failure | null;
        answer: Failure | null;
        maps: Failure | null;
        history: Failure | null;
    };
    requests: string[];
    fetch(url: string, init: {method: string; headers: Record<string, string>; body: string | FormData | undefined}): Promise<HttpResponse>;
};

function reply(status: number, body: unknown = {}): HttpResponse {
    return {status, json: async () => body};
}

function fail(failure: Failure): HttpResponse {
    return reply(failure.status, failure.code === undefined ? {} : {code: failure.code, detail: failure.code});
}

export function createFakeServer(): FakeServer {
    const server: FakeServer = {
        maps: [],
        points: [],
        invitations: new Map(),
        down: {value: false},
        hold: {current: null},
        failures: {createPoint: null, attachMedia: null, answer: null, maps: null, history: null},
        requests: [],
        fetch: async (url, init) => {
            if (server.down.value) {
                throw new TypeError('Network request failed');
            }

            if (server.hold.current !== null) {
                await server.hold.current;
            }

            const {pathname, searchParams} = new URL(url);
            const route = `${init.method} ${pathname.replace(/\/v2\/(points|maps)\/[^/]+/, '/v2/$1/:id')}`;
            server.requests.push(route);

            return handle(server, route, pathname, searchParams, init);
        },
    };

    return server;
}

function pointIdOf(pathname: string): string {
    return pathname.split('/')[3];
}

function handle(
    server: FakeServer,
    route: string,
    pathname: string,
    searchParams: URLSearchParams,
    init: {headers: Record<string, string>; body: string | FormData | undefined},
): HttpResponse {
    const json = typeof init.body === 'string' ? JSON.parse(init.body) : {};

    switch (route) {
        case 'GET /v2/health':
            return reply(200, {status: 'ok'});
        case 'POST /v2/invitations/join': {
            const invitation = server.invitations.get(json.token);

            if (invitation === undefined) {
                return reply(404, {code: 'invitation_not_found', detail: 'Invitation not found.'});
            }

            const existing = server.maps.find((map) => map.map_id === invitation.map_id);

            if (existing === undefined) {
                server.maps.push({...invitation, nickname: json.nickname});
            }

            return reply(existing === undefined ? 201 : 200, {
                contributor_id: 'contributor-1',
                map_id: invitation.map_id,
                map_name: invitation.map_name,
            });
        }
        case 'GET /v2/maps':
            if (server.failures.maps !== null) {
                return fail(server.failures.maps);
            }

            return reply(200, {
                maps: server.maps.map((map) => ({...map, role: 'contributor'})),
            });
        case 'POST /v2/points': {
            if (server.failures.createPoint !== null) {
                return fail(server.failures.createPoint);
            }

            if (!server.maps.some((map) => map.map_id === json.map_id)) {
                return reply(403, {code: 'not_authorized', detail: 'Not authorized.'});
            }

            const existing = server.points.find(
                (point) =>
                    point.map_id === json.map_id &&
                    point.latitude === json.latitude &&
                    point.longitude === json.longitude &&
                    point.time === json.time,
            );

            if (existing !== undefined) {
                return reply(200, {id: existing.id});
            }

            const created: ServerPoint = {
                id: `server-${server.points.length + 1}`,
                map_id: json.map_id,
                latitude: json.latitude,
                longitude: json.longitude,
                time: json.time,
                media: null,
                answers: [],
            };
            server.points.push(created);

            return reply(201, {id: created.id});
        }
        case 'POST /v2/points/:id/media': {
            if (server.failures.attachMedia !== null) {
                return fail(server.failures.attachMedia);
            }

            const point = server.points.find((candidate) => candidate.id === pointIdOf(pathname));

            if (point === undefined) {
                return reply(404, {code: 'point_not_found', detail: 'Point not found.'});
            }

            if (point.media !== null) {
                return reply(409, {code: 'media_already_attached', detail: 'Point already has media.'});
            }

            const form = init.body as FormData;
            point.media = {
                id: `media-${point.id}`,
                content_type: 'image/jpeg',
                size: 10,
                captured_at: String(form.get('captured_at')),
                url: `/v2/media/media-${point.id}`,
            };

            return reply(201, point.media);
        }
        case 'POST /v2/points/:id/survey-answers': {
            if (server.failures.answer !== null) {
                return fail(server.failures.answer);
            }

            const point = server.points.find((candidate) => candidate.id === pointIdOf(pathname));

            if (point === undefined) {
                return reply(404, {code: 'point_not_found', detail: 'Point not found.'});
            }

            const answer = {
                question_id: json.question_id,
                question: json.question,
                answer: json.answer,
                answered_at: json.answered_at ?? null,
                option_number: json.option_number ?? null,
                options: json.options ?? null,
            };
            point.answers = [...point.answers.filter((item) => item.question_id !== answer.question_id), answer];

            return reply(201, {point_id: point.id, ...answer});
        }
        case 'DELETE /v2/points/:id/survey-answers': {
            const point = server.points.find((candidate) => candidate.id === pointIdOf(pathname));

            if (point !== undefined) {
                point.answers = [];
            }

            return reply(204);
        }
        case 'GET /v2/maps/:id/points': {
            if (server.failures.history !== null) {
                return fail(server.failures.history);
            }

            const mapId = pathname.split('/')[3];

            if (!server.maps.some((map) => map.map_id === mapId)) {
                return reply(403, {code: 'contributor_removed', detail: 'Contributor removed.'});
            }

            const newestFirst = server.points.filter((point) => point.map_id === mapId).reverse();
            const start = Number(searchParams.get('cursor') ?? 0);
            const page = newestFirst.slice(start, start + 10);

            return reply(200, {
                points: page.map((point) => ({
                    id: point.id,
                    time: point.time,
                    latitude: point.latitude,
                    longitude: point.longitude,
                    message: null,
                    media: point.media,
                    survey_answers: point.answers,
                })),
                next: start + 10 < newestFirst.length ? String(start + 10) : null,
            });
        }
        default:
            return reply(404, {detail: `The fake server has no ${route}`});
    }
}
