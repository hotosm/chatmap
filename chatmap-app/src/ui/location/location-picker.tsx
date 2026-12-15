import {Image, type ImageProps} from 'expo-image';
import {useEffect, useRef, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';

import {colors} from '@/ui/theme';

import {locate} from './locate';
import {MAP_PAGE} from './map-page';
import {parsePageMessage} from './page-message';
import {pickerView, type Coordinates, type Fix} from './picker-view';

const icons = {
    back: require('@/assets/icons/arrow-left.svg'),
    current: require('@/assets/icons/crosshair.svg'),
    pin: require('@/assets/icons/geo-alt.svg'),
};

function Option({icon, title, detail, disabled, onPress, testID}: {
    icon: ImageProps['source'];
    title: string;
    detail: string;
    disabled: boolean;
    onPress: () => void;
    testID: string;
}) {
    return (
        <Pressable testID={testID} disabled={disabled} onPress={onPress} style={[styles.option, disabled && styles.disabled]}>
            <Image source={icon} tintColor={colors.text} style={styles.optionIcon} />
            <View style={styles.optionText}>
                <Text style={styles.optionTitle}>{title}</Text>
                <Text style={styles.optionDetail}>{detail}</Text>
            </View>
        </Pressable>
    );
}

export function LocationPicker({online, onClose, onPick}: {
    online: boolean;
    onClose: () => void;
    onPick: (latitude: number, longitude: number) => void;
}) {
    const insets = useSafeAreaInsets();
    const webViewRef = useRef<WebView>(null);
    const [fix, setFix] = useState<Fix>({status: 'locating'});
    const [mapShown, setMapShown] = useState(online);
    const [mapReady, setMapReady] = useState(false);
    const [mapFailed, setMapFailed] = useState(false);
    const [center, setCenter] = useState<Coordinates | null>(null);

    if (online && !mapShown) {
        setMapShown(true);
    }

    useEffect(() => {
        let active = true;

        void locate().then((next) => {
            if (active) {
                setFix(next);
            }
        });

        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (mapReady && fix.status === 'located') {
            const {latitude, longitude} = fix.coordinates;
            webViewRef.current?.injectJavaScript(`showPosition(${longitude}, ${latitude}); true;`);
        }
    }, [mapReady, fix]);

    function receive(event: WebViewMessageEvent) {
        const message = parsePageMessage(event.nativeEvent.data);

        if (message === null) {
            return;
        }

        if (message.type === 'ready') {
            setMapReady(true);
        } else if (message.type === 'failed') {
            setMapFailed(true);
        } else {
            setCenter({latitude: message.latitude, longitude: message.longitude});
        }
    }

    const view = pickerView({fix, mapShown, mapFailed, center});

    return (
        <Modal animationType="slide" onRequestClose={onClose}>
            <View style={styles.picker} testID="location-picker">
                <View style={[styles.header, {paddingTop: insets.top + 8}]}>
                    <Pressable testID="close-location-picker" hitSlop={8} onPress={onClose}>
                        <Image source={icons.back} tintColor={colors.text} style={styles.backIcon} />
                    </Pressable>
                    <Text style={styles.title}>Send location</Text>
                </View>
                <View style={styles.map}>
                    {view.mapNotice === null ? (
                        <WebView
                            ref={webViewRef}
                            originWhitelist={['*']}
                            source={{html: MAP_PAGE}}
                            applicationNameForUserAgent="chatmap-app"
                            onMessage={receive}
                            onError={() => setMapFailed(true)}
                        />
                    ) : (
                        <Text style={styles.mapNotice}>{view.mapNotice}</Text>
                    )}
                </View>
                <View style={[styles.options, {paddingBottom: insets.bottom + 10}]}>
                    <Option
                        testID="send-current-location"
                        icon={icons.current}
                        title="Send your current location"
                        detail={view.current.detail}
                        disabled={!view.current.enabled}
                        onPress={() => {
                            if (fix.status === 'located') {
                                onPick(fix.coordinates.latitude, fix.coordinates.longitude);
                            }
                        }}
                    />
                    <Option
                        testID="send-selected-location"
                        icon={icons.pin}
                        title="Send selected location"
                        detail={view.selected.detail}
                        disabled={!view.selected.enabled}
                        onPress={() => {
                            if (center !== null) {
                                onPick(center.latitude, center.longitude);
                            }
                        }}
                    />
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    picker: {
        flex: 1,
        backgroundColor: colors.background,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        paddingHorizontal: 16,
        paddingBottom: 12,
        backgroundColor: colors.surface,
    },
    backIcon: {
        width: 24,
        height: 24,
    },
    title: {
        color: colors.text,
        fontSize: 18,
        fontWeight: '600',
    },
    map: {
        flex: 1,
        justifyContent: 'center',
    },
    mapNotice: {
        paddingHorizontal: 24,
        color: colors.textMuted,
        fontSize: 14,
        textAlign: 'center',
    },
    options: {
        paddingTop: 4,
        backgroundColor: colors.surface,
    },
    option: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        paddingHorizontal: 16,
        paddingVertical: 12,
    },
    optionIcon: {
        width: 24,
        height: 24,
    },
    optionText: {
        flex: 1,
        gap: 2,
    },
    optionTitle: {
        color: colors.text,
        fontSize: 16,
    },
    optionDetail: {
        color: colors.textMuted,
        fontSize: 13,
    },
    disabled: {
        opacity: 0.5,
    },
});
