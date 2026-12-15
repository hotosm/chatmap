import type {ApiClient, ApiDependencies} from '@/api';
import type {Capture} from '@/capture';
import type {Connectivity} from '@/connectivity';
import type {History} from '@/history';
import type {Mapping} from '@/mapping';
import type {Maps} from '@/maps';
import type {MediaFiles, Points} from '@/points';
import type {Storage} from '@/storage';

export type Platform = {
    storage: Storage;
    api: Omit<ApiDependencies, 'reachability'>;
    pointsFiles: MediaFiles;
    unusedFiles: MediaFiles;
    capture: Capture;
    now: () => number;
    newId: () => string;
    log?: (message: string, error: unknown) => void;
};

export type App = {
    storage: Storage;
    connectivity: Connectivity;
    api: ApiClient;
    maps: Maps;
    points: Points;
    history: History;
    mapping: Mapping;
    capture: Capture;
    start(): () => void;
    wake(): void;
    whenIdle(): Promise<void>;
};
