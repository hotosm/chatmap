import {useVideoPlayer, VideoView} from 'expo-video';
import {useState} from 'react';
import {Modal, StyleSheet, Text, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaView} from 'react-native-safe-area-context';

import {IconButton} from '@/components/ui';

import {FullScreenLocation} from './full-screen-location';
import {ZoomablePhoto} from './zoomable-photo';

type PlayableSource = {uri: string; headers?: Record<string, string>};

export type ViewableMedia =
    | {media: 'photo'; source: PlayableSource}
    | {media: 'video'; source: PlayableSource}
    | {media: 'location'; latitude: number; longitude: number};

function FullScreenVideo({source}: {source: PlayableSource}) {
    const player = useVideoPlayer(source, (created) => created.play());
    return <VideoView player={player} style={styles.fill} nativeControls contentFit="contain" />;
}

function ViewerContent({item, onClose}: {item: ViewableMedia; onClose: () => void}) {
    const [failed, setFailed] = useState(false);

    return (
        <GestureHandlerRootView style={styles.screen}>
            <SafeAreaView style={styles.fill} testID="media-viewer">
                <View style={styles.header}>
                    <IconButton
                        source={require('@/assets/icons/x-lg-white.svg')}
                        accessibilityLabel="Close the viewer"
                        onPress={onClose}
                        testID="close-viewer"
                    />
                </View>
                {failed ? (
                    <Text style={styles.problem}>Could not load the photo</Text>
                ) : item.media === 'location' ? (
                    <FullScreenLocation latitude={item.latitude} longitude={item.longitude} />
                ) : item.media === 'photo' ? (
                    <ZoomablePhoto source={item.source} onError={() => setFailed(true)} />
                ) : (
                    <FullScreenVideo source={item.source} />
                )}
            </SafeAreaView>
        </GestureHandlerRootView>
    );
}

export function MediaViewer({item, onClose}: {item: ViewableMedia | null; onClose: () => void}) {
    return (
        <Modal visible={item !== null} animationType="fade" onRequestClose={onClose}>
            {item && <ViewerContent item={item} onClose={onClose} />}
        </Modal>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: '#000000',
    },
    fill: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        padding: 8,
        zIndex: 1,
        backgroundColor: '#000000',
    },
    problem: {
        flex: 1,
        color: '#FFFFFF',
        fontSize: 16,
        textAlign: 'center',
        textAlignVertical: 'center',
    },
});
