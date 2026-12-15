import type {MediaFiles} from '@/points';

export type FakeFiles = MediaFiles & {stored: () => Promise<string[]>; all: Set<string>};

export function createFakeFiles(prefix: string): FakeFiles {
    const all = new Set<string>();
    let copies = 0;

    return {
        all,
        keep: async () => {
            copies += 1;
            const uri = `${prefix}://${copies}`;
            all.add(uri);

            return uri;
        },
        stored: async () => [...all],
        delete: async (uri) => {
            all.delete(uri);
        },
    };
}
