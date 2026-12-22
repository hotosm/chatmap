import * as Crypto from 'expo-crypto';
import {Directory, File, Paths} from 'expo-file-system';

export type MediaKind = 'photo' | 'video' | 'audio';

const MEDIA_FOLDER_NAME = 'chatmap-media';

const EXTENSIONS_THE_SERVER_TAKES: Record<MediaKind, readonly string[]> = {
    photo: ['jpg', 'jpeg', 'png'],
    video: ['mp4', 'mov'],
    audio: ['m4a', 'mp3', 'ogg', 'opus', 'wav'],
};

function mediaFolder(): Directory {
    const folder = new Directory(Paths.document, MEDIA_FOLDER_NAME);
    folder.create({idempotent: true, intermediates: true});
    return folder;
}

function extensionFor(captureUri: string, kind: MediaKind): string {
    const withoutQuery = captureUri.split('?')[0] ?? captureUri;
    const lastDot = withoutQuery.lastIndexOf('.');
    const lastSlash = withoutQuery.lastIndexOf('/');
    const extension = lastDot > lastSlash ? withoutQuery.slice(lastDot + 1).toLowerCase() : '';
    const accepted = EXTENSIONS_THE_SERVER_TAKES[kind];

    return accepted.includes(extension) ? extension : accepted[0];
}

export async function adoptCapture(captureUri: string, kind: MediaKind): Promise<string> {
    const fileName = `${Crypto.randomUUID()}.${extensionFor(captureUri, kind)}`;
    await new File(captureUri).move(new File(mediaFolder(), fileName));
    return fileName;
}

export function mediaFile(fileName: string): File {
    return new File(Paths.document, MEDIA_FOLDER_NAME, fileName);
}

function deleteIfThere(file: File): void {
    try {
        if (file.exists) {
            file.delete();
        }
    } catch (error) {
        console.warn('Could not delete a media file', file.uri, error);
    }
}

export function deleteMediaFile(fileName: string): void {
    deleteIfThere(mediaFile(fileName));
}

export function discardCapture(captureUri: string): void {
    deleteIfThere(new File(captureUri));
}
