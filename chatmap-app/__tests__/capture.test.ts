import {formatClock, LONGEST_VIDEO_SECONDS} from '@/features/capture/camera-modal';

jest.mock('expo-camera', () => ({Camera: {}, CameraView: () => null}));
jest.mock('@/components/ui', () => ({IconButton: () => null, showPermissionAlert: jest.fn()}));
jest.mock('@/lib/files', () => ({discardCapture: jest.fn()}));

describe('formatClock', () => {
    it('shows minutes and two digits of seconds, never below zero', () => {
        expect(formatClock(LONGEST_VIDEO_SECONDS)).toBe('0:30');
        expect(formatClock(27.9)).toBe('0:27');
        expect(formatClock(3)).toBe('0:03');
        expect(formatClock(65)).toBe('1:05');
        expect(formatClock(-0.4)).toBe('0:00');
    });
});
