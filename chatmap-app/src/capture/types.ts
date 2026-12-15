import type {MediaKind} from '@/conversation';

export const VIDEO_LIMIT_SECONDS = 30;

export type PermissionState = {granted: boolean; can_ask_again: boolean};

export type PermissionPort = {
    get(): Promise<PermissionState>;
    request(): Promise<PermissionState>;
};

export type Permission = {granted: true} | {granted: false; can_ask_again: boolean};

export type LocationCaptured = {kind: 'captured'; latitude: number; longitude: number};

export type MediaCaptured = {kind: 'captured'; media: MediaKind; file: string};

export type Cancelled = {kind: 'cancelled'};

export type LocationResult = LocationCaptured | Cancelled;

export type MediaResult = MediaCaptured | Cancelled | {kind: 'no_permission'; can_ask_again: boolean};

export type CaptureRequest =
    | {kind: 'location'; finish(result: LocationResult): void; cancel(): void}
    | {kind: 'photo_or_video'; finish(result: MediaCaptured | Cancelled): void; cancel(): void}
    | {kind: 'audio'; finish(result: MediaCaptured | Cancelled): void; cancel(): void};

export type CaptureOptions = {
    camera: PermissionPort;
    microphone: PermissionPort;
    openSettings: () => Promise<void>;
    deleteFile: (file: string) => Promise<void>;
    log?: (message: string, error: unknown) => void;
};

export type Capture = {
    location(): Promise<LocationResult>;
    photoOrVideo(): Promise<MediaResult>;
    audio(): Promise<MediaResult>;
    microphoneForVideo(): Promise<Permission>;
    cameraPermission(): Promise<Permission>;
    openSettings(): Promise<void>;
    release(file: string): Promise<void>;
    current(): CaptureRequest | null;
    subscribe(listener: () => void): () => void;
};
