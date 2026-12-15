import {router, useFocusEffect} from 'expo-router';
import {Stack} from 'expo-router/stack';
import {useCallback, useState} from 'react';
import {Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {MapItem} from '@/maps';
import {useApp} from '@/ui/app-context';
import {Button} from '@/ui/button';
import {colors, shadow} from '@/ui/theme';
import {useOnline} from '@/ui/use-online';
import {useStorageQuery} from '@/ui/use-storage-query';

function MapRow({map}: {map: MapItem}) {
    return (
        <Pressable
            testID={`map-item-${map.map_id}`}
            onPress={() => router.push({pathname: '/map/[id]', params: {id: map.map_id}})}
            style={styles.item}
        >
            <Text style={styles.itemName}>{map.map_name ?? 'Untitled map'}</Text>
            <Text style={styles.itemNickname}>Contributing as {map.nickname}</Text>
        </Pressable>
    );
}

function EmptyList() {
    return (
        <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No maps yet</Text>
            <Text style={styles.emptyMessage}>Scan an invitation from the map owner to start contributing.</Text>
        </View>
    );
}

export default function MapListScreen() {
    const app = useApp();
    const insets = useSafeAreaInsets();
    const online = useOnline(app.connectivity);
    const list = useStorageQuery(app.storage, (db) => app.maps.list(db));
    const [refreshing, setRefreshing] = useState(false);
    const [failed, setFailed] = useState(false);

    const refresh = useCallback(async () => {
        setRefreshing(true);

        try {
            setFailed((await app.maps.refresh()) !== 'refreshed');
        } catch (error) {
            console.warn('Refreshing the maps failed', error);
            setFailed(true);
        } finally {
            setRefreshing(false);
        }
    }, [app]);

    useFocusEffect(
        useCallback(() => {
            if (app.connectivity.online()) {
                void refresh();
            }
        }, [app, refresh]),
    );

    function scan() {
        if (!online) {
            Alert.alert('You are offline', 'You need a connection to join a map.');

            return;
        }

        router.push('/scan');
    }

    const refreshedAt = list?.refreshed_at ?? null;

    return (
        <View style={styles.container} testID="map-list">
            <Stack.Screen options={{title: 'ChatMap'}} />
            <FlatList
                data={list?.maps ?? []}
                keyExtractor={(map) => map.map_id}
                renderItem={({item}) => <MapRow map={item} />}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
                ListEmptyComponent={list === null ? null : <EmptyList />}
                ListHeaderComponent={
                    !online ? (
                        <Text style={styles.offline}>You are offline. Showing the last saved list.</Text>
                    ) : failed ? (
                        <Text style={styles.warning}>Could not refresh the list. Showing the last saved copy.</Text>
                    ) : null
                }
                ListFooterComponent={
                    list === null ? null : (
                        <Text style={styles.footer}>
                            {refreshedAt === null ? 'Not updated yet' : `Updated ${new Date(refreshedAt).toLocaleString()}`}
                        </Text>
                    )
                }
                contentContainerStyle={styles.list}
            />
            <View style={[styles.actions, {paddingBottom: insets.bottom + 16}]}>
                <Button label="Scan invitation" testID="scan-invitation" onPress={scan} style={!online && styles.dimmed} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.background,
    },
    list: {
        flexGrow: 1,
        padding: 16,
        gap: 12,
    },
    item: {
        padding: 16,
        borderRadius: 8,
        backgroundColor: colors.surface,
        boxShadow: shadow,
    },
    itemName: {
        color: colors.text,
        fontSize: 16,
        fontWeight: '600',
    },
    itemNickname: {
        marginTop: 4,
        color: colors.textMuted,
        fontSize: 14,
    },
    empty: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    emptyTitle: {
        color: colors.text,
        fontSize: 18,
        fontWeight: '600',
    },
    emptyMessage: {
        marginTop: 8,
        color: colors.textMuted,
        fontSize: 14,
        textAlign: 'center',
    },
    warning: {
        color: colors.danger,
        fontSize: 14,
    },
    offline: {
        color: colors.textMuted,
        fontSize: 14,
    },
    footer: {
        marginTop: 4,
        color: colors.textMuted,
        fontSize: 12,
        textAlign: 'center',
    },
    actions: {
        paddingHorizontal: 16,
        paddingTop: 12,
        backgroundColor: colors.surface,
    },
    dimmed: {
        opacity: 0.5,
    },
});
