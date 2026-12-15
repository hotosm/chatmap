export type PageMessage =
    | {type: 'ready'}
    | {type: 'failed'}
    | {type: 'center'; latitude: number; longitude: number};

export function parsePageMessage(data: string): PageMessage | null {
    let message: unknown;

    try {
        message = JSON.parse(data);
    } catch {
        return null;
    }

    if (typeof message !== 'object' || message === null) {
        return null;
    }

    const fields = message as Record<string, unknown>;

    if (fields.type === 'ready' || fields.type === 'failed') {
        return {type: fields.type};
    }

    if (fields.type === 'center' && typeof fields.latitude === 'number' && typeof fields.longitude === 'number') {
        return {type: 'center', latitude: fields.latitude, longitude: fields.longitude};
    }

    return null;
}
