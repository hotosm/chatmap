export function secondsLeft(elapsedMs: number, limitSeconds: number): number {
    return Math.min(limitSeconds, Math.max(0, Math.ceil(limitSeconds - elapsedMs / 1000)));
}
