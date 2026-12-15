import {StyleSheet, View} from 'react-native';

import type {Item} from '@/timeline';

import {BotBubble, Notice, SentBubble, TextBubble} from './bubbles';
import {LocationPicture} from './location-bubble';
import {AlertBelow, MarkView, type MarkActions} from './marks';
import {MediaPicture} from './media-picture';
import {rejectionText} from './rejection-text';

export type ChatActions = MarkActions & {
    choose: (questionId: string, optionNumber: number) => void;
    chooseRecovery: (optionNumber: number) => void;
    loadMore: () => void;
    reload: () => void;
};

function noticeText(notice: Extract<Item, {kind: 'notice'}>['notice']): string {
    switch (notice) {
        case 'load_more':
            return 'Tap to load more';
        case 'loading_more':
            return 'Loading…';
        case 'history_offline':
            return 'History is not available offline.';
        case 'history_failed':
            return 'Could not load your history. Tap to retry.';
        case 'no_access':
            return 'You no longer have access to this map.';
    }
}

function Body({item, actions}: {item: Item; actions: ChatActions}) {
    switch (item.kind) {
        case 'notice':
            return (
                <Notice
                    text={noticeText(item.notice)}
                    onPress={
                        item.notice === 'load_more'
                            ? actions.loadMore
                            : item.notice === 'history_failed'
                              ? actions.reload
                              : undefined
                    }
                />
            );
        case 'bot_text':
            return <BotBubble text={item.text} />;
        case 'bot_question':
            return (
                <BotBubble
                    text={item.prompt}
                    options={item.options}
                    chosen={item.chosen_option_number}
                    tappable={item.tappable}
                    onChoose={(optionNumber) => actions.choose(item.question_id, optionNumber)}
                />
            );
        case 'bot_recovery':
            return (
                <BotBubble
                    text={item.text}
                    options={item.options}
                    chosen={item.chosen_option_number}
                    tappable={item.tappable}
                    onChoose={actions.chooseRecovery}
                />
            );
        case 'user_text':
            return <TextBubble text={item.text} time={item.time} />;
        case 'user_location':
            return (
                <>
                    <SentBubble time={item.time} marks={<MarkView mark={item.mark} what="Location" />}>
                        <LocationPicture latitude={item.latitude} longitude={item.longitude} />
                    </SentBubble>
                    {item.mark.state === 'rejected' || item.mark.state === 'stuck' ? (
                        <AlertBelow
                            mark={item.mark}
                            rejection={item.mark.state === 'rejected' ? rejectionText({part: 'location'}, item.mark.reason) : ''}
                            actions={actions}
                        />
                    ) : null}
                </>
            );
        case 'user_media':
            return (
                <>
                    <SentBubble time={item.time} marks={<MarkView mark={item.mark} what={`The ${item.media_kind}`} />}>
                        <MediaPicture media={item.media_kind} source={item.source} />
                    </SentBubble>
                    {item.mark.state === 'rejected' || item.mark.state === 'stuck' ? (
                        <AlertBelow
                            mark={item.mark}
                            rejection={
                                item.mark.state === 'rejected'
                                    ? rejectionText({part: 'media', media: item.media_kind}, item.mark.reason)
                                    : ''
                            }
                            actions={actions}
                        />
                    ) : null}
                </>
            );
        case 'user_answer':
            return (
                <>
                    <TextBubble text={item.text} time={item.time} marks={<MarkView mark={item.mark} what="Answer" />} />
                    {item.mark.state === 'rejected' || item.mark.state === 'stuck' ? (
                        <AlertBelow
                            mark={item.mark}
                            rejection={item.mark.state === 'rejected' ? rejectionText({part: 'answer'}, item.mark.reason) : ''}
                            actions={actions}
                        />
                    ) : null}
                </>
            );
    }
}

export function ChatItem({item, actions}: {item: Item; actions: ChatActions}) {
    return (
        <View style={[styles.item, item.kind === 'notice' && styles.notice]} testID={`item-${item.key}`}>
            <Body item={item} actions={actions} />
        </View>
    );
}

const styles = StyleSheet.create({
    item: {
        gap: 4,
        alignItems: 'flex-end',
    },
    notice: {
        alignItems: 'flex-start',
    },
});
