import type {ErrorBoundaryProps} from 'expo-router';
import {router} from 'expo-router';
import {useState} from 'react';
import {Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@/components/theme';
import {Button, ErrorScreen} from '@/components/ui';
import type {MapListItem} from '@/features/maps/maps-db';
import {formatMoment, nameOf, useMapList, useMapsRefresh} from '@/features/maps/maps';
import {useIsOnline} from '@/lib/connectivity';

export function ErrorBoundary({retry}: ErrorBoundaryProps) {
    return <ErrorScreen onBack={() => void retry()} />;
}

function MapRow({map}: {map: MapListItem}) {
    return (
        <Pressable
            testID={`map-item-${map.id}`}
            accessibilityRole="button"
            onPress={() => router.push({pathname: '/map/[id]', params: {id: map.id}})}
            style={({pressed}) => [styles.row, pressed && styles.rowPressed]}>
            <Text style={styles.mapName}>{nameOf(map.name)}</Text>
            <Text style={styles.nickname}>Contributing as {map.nickname}</Text>
        </Pressable>
    );
}

export default function MapListScreen() {
    const mapList = useMapList();
    const refresh = useMapsRefresh();
    const online = useIsOnline();
    const [pulling, setPulling] = useState(false);

    const maps = mapList.data?.maps ?? [];
    const updatedAt = mapList.data?.updatedAt ?? null;
    const status = !online
        ? 'Offline. Showing the last saved copy.'
        : refresh.isError
          ? 'Could not refresh. Showing the last saved copy.'
          : null;

    const pullToRefresh = () => {
        setPulling(true);
        void refresh.refetch({cancelRefetch: false}).finally(() => setPulling(false));
    };

    const scanInvitation = () => {
        if (!online) {
            Alert.alert('No connection', 'Joining a map needs a connection.');
            return;
        }
        router.push('/scan');
    };

    const saveOfflineMap = () => {
        if (!online) {
            Alert.alert('No connection', 'Saving a map needs a connection.');
            return;
        }
        router.push('/offline-map');
    };

    return (
        <SafeAreaView edges={['bottom']} style={styles.screen}>
            {status !== null && <Text style={styles.status}>{status}</Text>}
            {updatedAt !== null && <Text style={styles.updatedAt}>Updated {formatMoment(updatedAt)}</Text>}
            <FlatList
                testID="map-list"
                data={maps}
                keyExtractor={(map) => map.id}
                renderItem={({item}) => <MapRow map={item} />}
                refreshControl={<RefreshControl refreshing={pulling} onRefresh={pullToRefresh} />}
                contentContainerStyle={maps.length === 0 ? styles.emptyList : undefined}
                ListEmptyComponent={
                    mapList.isPending ? null : (
                        <Text style={styles.emptyText}>
                            You are not contributing to any map yet. Scan an invitation to join one.
                        </Text>
                    )
                }
            />
            <Button
                label="Scan invitation"
                onPress={scanInvitation}
                testID="scan-invitation"
                style={[styles.scanButton, !online && styles.dimmed]}
            />
            <Button
                label="Save offline map"
                variant="secondary"
                onPress={saveOfflineMap}
                testID="save-offline-map"
                style={[styles.offlineMapButton, !online && styles.dimmed]}
            />
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: colors.background,
    },
    status: {
        paddingHorizontal: 16,
        paddingVertical: 8,
        color: colors.warning,
        backgroundColor: colors.warningSurface,
    },
    updatedAt: {
        paddingHorizontal: 16,
        paddingTop: 8,
        color: colors.textMuted,
        fontSize: 13,
    },
    row: {
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
    },
    rowPressed: {
        backgroundColor: colors.surface,
    },
    mapName: {
        color: colors.text,
        fontSize: 16,
        fontWeight: '600',
    },
    nickname: {
        marginTop: 2,
        color: colors.textMuted,
        fontSize: 14,
    },
    emptyList: {
        flexGrow: 1,
        justifyContent: 'center',
        padding: 24,
    },
    emptyText: {
        color: colors.textMuted,
        fontSize: 15,
        textAlign: 'center',
    },
    scanButton: {
        marginTop: 12,
        marginHorizontal: 16,
    },
    offlineMapButton: {
        margin: 16,
        marginTop: 10,
    },
    dimmed: {
        opacity: 0.4,
    },
});
