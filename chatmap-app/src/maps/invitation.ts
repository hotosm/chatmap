const INVITATION = /^hot-chatmap:\/\/join\?token=([A-Za-z0-9_-]+)$/;

export function parseInvitation(text: string): string | null {
    return INVITATION.exec(text.trim())?.[1] ?? null;
}
