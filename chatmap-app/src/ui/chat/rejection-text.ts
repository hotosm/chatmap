import type {MediaKind} from '@/conversation';

export type RejectedPart = {part: 'location'} | {part: 'media'; media: MediaKind} | {part: 'answer'};

const NO_ACCESS = new Set(['not_authorized', 'contributor_removed']);

export function rejectionText(rejected: RejectedPart, reason: string): string {
    switch (rejected.part) {
        case 'location':
            if (NO_ACCESS.has(reason)) {
                return 'You can no longer contribute to this map.';
            }

            return reason === 'map_not_found' ? 'This map no longer exists.' : 'The server rejected this point.';
        case 'media':
            if (reason === 'unsupported_media_type') {
                return 'This file type is not supported.';
            }

            if (reason === 'file_missing') {
                return `The ${rejected.media} is no longer on this device.`;
            }

            return NO_ACCESS.has(reason)
                ? `This ${rejected.media} could not be attached to its point.`
                : `The server rejected this ${rejected.media}.`;
        case 'answer':
            if (reason === 'survey_closed') {
                return 'The survey for this map was turned off. You can keep mapping.';
            }

            return NO_ACCESS.has(reason)
                ? 'This answer could not be saved on its point.'
                : 'The server rejected this answer.';
    }
}
