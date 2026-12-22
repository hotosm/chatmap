export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;

export type Zoom = {scale: number; x: number; y: number};

export const NO_ZOOM: Zoom = {scale: MIN_SCALE, x: 0, y: 0};

export function clampScale(scale: number): number {
    'worklet';
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export function clampOffset(offset: number, scale: number, viewSize: number): number {
    'worklet';
    const reach = ((scale - 1) * viewSize) / 2;
    if (reach <= 0) return 0;
    return Math.min(reach, Math.max(-reach, offset));
}

export function zoomAt(
    from: Zoom,
    toScale: number,
    pointX: number,
    pointY: number,
    width: number,
    height: number,
): Zoom {
    'worklet';
    const scale = clampScale(toScale);
    const fromCenterX = pointX - width / 2;
    const fromCenterY = pointY - height / 2;
    const ratio = scale / from.scale;

    return {
        scale,
        x: clampOffset(fromCenterX - (fromCenterX - from.x) * ratio, scale, width),
        y: clampOffset(fromCenterY - (fromCenterY - from.y) * ratio, scale, height),
    };
}
