import {Image} from 'expo-image';
import {StyleSheet, View, type LayoutChangeEvent} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Animated, {ReduceMotion, useAnimatedStyle, useSharedValue, withSpring} from 'react-native-reanimated';

import {clampOffset, DOUBLE_TAP_SCALE, NO_ZOOM, zoomAt, type Zoom} from './zoom';

const SETTLE = {duration: 400, dampingRatio: 1, reduceMotion: ReduceMotion.System};

export function ZoomablePhoto({source, onError}: {source: {uri: string; headers?: Record<string, string>}; onError: () => void}) {
    const width = useSharedValue(0);
    const height = useSharedValue(0);
    const scale = useSharedValue(NO_ZOOM.scale);
    const x = useSharedValue(NO_ZOOM.x);
    const y = useSharedValue(NO_ZOOM.y);
    const start = useSharedValue<Zoom>(NO_ZOOM);

    const onLayout = (event: LayoutChangeEvent) => {
        width.set(event.nativeEvent.layout.width);
        height.set(event.nativeEvent.layout.height);
    };

    const show = (zoom: Zoom) => {
        'worklet';
        scale.set(zoom.scale);
        x.set(zoom.x);
        y.set(zoom.y);
    };

    const settle = (zoom: Zoom) => {
        'worklet';
        scale.set(withSpring(zoom.scale, SETTLE));
        x.set(withSpring(zoom.x, SETTLE));
        y.set(withSpring(zoom.y, SETTLE));
    };

    const pinch = Gesture.Pinch()
        .onStart(() => {
            start.set({scale: scale.get(), x: x.get(), y: y.get()});
        })
        .onUpdate((event) => {
            const from = start.get();
            show(zoomAt(from, from.scale * event.scale, event.focalX, event.focalY, width.get(), height.get()));
        });

    const pan = Gesture.Pan()
        .maxPointers(1)
        .onStart(() => {
            start.set({scale: scale.get(), x: x.get(), y: y.get()});
        })
        .onUpdate((event) => {
            const from = start.get();
            x.set(clampOffset(from.x + event.translationX, from.scale, width.get()));
            y.set(clampOffset(from.y + event.translationY, from.scale, height.get()));
        });

    const doubleTap = Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((event) => {
            const current = {scale: scale.get(), x: x.get(), y: y.get()};
            settle(
                current.scale > NO_ZOOM.scale
                    ? NO_ZOOM
                    : zoomAt(current, DOUBLE_TAP_SCALE, event.x, event.y, width.get(), height.get()),
            );
        });

    const photoStyle = useAnimatedStyle(() => ({
        transform: [{translateX: x.get()}, {translateY: y.get()}, {scale: scale.get()}],
    }));

    return (
        <GestureDetector gesture={Gesture.Exclusive(doubleTap, Gesture.Simultaneous(pinch, pan))}>
            <View style={styles.fill} onLayout={onLayout} testID="viewer-photo">
                <Animated.View style={[styles.fill, photoStyle]}>
                    <Image source={source} style={styles.fill} contentFit="contain" onError={onError} />
                </Animated.View>
            </View>
        </GestureDetector>
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
    },
});
