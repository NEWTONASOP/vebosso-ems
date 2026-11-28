// ============================================================================
// VEBOSSO EMS — Production orders as a list of cards
//   OrdersList          the cards (owner's Production → Orders, and others' list)
//   AssignedOrdersScreen  manager / member: the orders shared with them
//   OrdersShortcut      manager dashboard / member home: opens that list; shows
//                       only for someone who has been sent an order
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T, appSoftShadow, screenChrome } from '../constants/theme';
import { countMyOpenOrders, fetchOrders, ORDER_STATUS_LABEL, orderTitle, type OrderSummary } from '../lib/productionOrders';
import { ProductionOrderStatus } from '../types/database';

const TONE: Record<ProductionOrderStatus, { color: string; bg: string }> = {
  draft: { color: T.inkSoft, bg: T.soft },
  shared: { color: T.amber, bg: T.amberSoft },
  done: { color: T.green, bg: T.greenSoft },
};

export function OrdersList({
  orders,
  names,
  onOpen,
}: {
  orders: OrderSummary[];
  /** Owner: names of the people each order is shared with. */
  names?: Record<string, string>;
  onOpen: (o: OrderSummary) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      {orders.map((o) => {
        const tone = TONE[o.status];
        const meta = [o.function_date ? format(parseISO(o.function_date), 'd MMM yyyy') : null, o.venue].filter(Boolean).join(' · ');
        const who = names ? o.people.map((p) => names[p]).filter(Boolean).join(', ') : '';
        return (
          <Pressable
            key={o.id}
            onPress={() => onOpen(o)}
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
            accessibilityLabel={`${orderTitle(o)}, ${ORDER_STATUS_LABEL[o.status]}`}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title} numberOfLines={1}>
                {orderTitle(o)}
              </Text>
              {meta ? (
                <Text style={styles.meta} numberOfLines={1}>
                  {meta}
                </Text>
              ) : null}
              <Text style={styles.meta} numberOfLines={1}>
                {o.lineCount ? `${o.checkedCount} of ${o.lineCount} OK` : 'No items yet'}
                {who ? ` · ${who}` : ''}
              </Text>
            </View>
            <View style={[styles.chip, { backgroundColor: tone.bg }]}>
              <Text style={[styles.chipText, { color: tone.color }]}>{ORDER_STATUS_LABEL[o.status]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function AssignedOrdersScreen({ role }: { role: 'manager' | 'member' }) {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetchOrders();
    if (res.success) {
      // Still to send first.
      setOrders([...res.data].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done')));
      setError('');
    } else {
      setError(res.error);
    }
    setIsLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const goBack = () => (router.canGoBack() ? router.back() : router.replace((role === 'manager' ? '/(manager)/dashboard' : '/(member)/home') as any));

  return (
    <View style={screenChrome.root}>
      <View style={screenChrome.headerRow}>
        <View style={styles.titleRow}>
          <Pressable onPress={goBack} style={styles.back} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <Feather name="chevron-left" size={22} color={T.ink} />
          </Pressable>
          <View>
            <Text style={screenChrome.title}>Orders</Text>
            <Text style={screenChrome.subtitle}>{isLoading ? 'Loading…' : 'Assigned to you'}</Text>
          </View>
        </View>
      </View>
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {isLoading ? (
          <ActivityIndicator color={T.charcoal} style={{ marginTop: 40 }} />
        ) : orders.length ? (
          <OrdersList orders={orders} onOpen={(o) => router.push(`/(${role})/orders/${o.id}` as any)} />
        ) : (
          <Text style={styles.empty}>No orders yet.</Text>
        )}
      </ScrollView>
    </View>
  );
}

export function OrdersShortcut({ role }: { role: 'manager' | 'member' }) {
  const router = useRouter();
  const [counts, setCounts] = useState<{ open: number; total: number } | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void countMyOpenOrders().then((c) => active && setCounts(c));
      return () => {
        active = false;
      };
    }, []),
  );

  if (!counts?.total) return null;

  return (
    <Pressable
      style={({ pressed }) => [styles.shortcut, pressed && { opacity: 0.9 }]}
      onPress={() => router.push(`/(${role})/orders` as any)}
      accessibilityRole="button"
      accessibilityLabel="Orders"
    >
      <View style={styles.shortcutIcon}>
        <Feather name="package" size={17} color={T.amber} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.shortcutTitle}>Orders</Text>
        <Text style={styles.shortcutHint} numberOfLines={1}>
          {counts.open ? `${counts.open} to dispatch` : 'All dispatched'}
        </Text>
      </View>
      <Feather name="chevron-right" size={18} color={T.mute} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 14,
    ...screenChrome.card,
  },
  title: { fontFamily: 'Inter_700Bold', fontSize: 15.5, color: T.ink },
  meta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 2 },
  chip: { paddingHorizontal: 10, height: 26, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  back: { width: 32, height: 40, justifyContent: 'center', marginLeft: -8 },
  body: { paddingHorizontal: 20, paddingBottom: 130 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 10 },
  empty: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center', marginTop: 40 },
  // Same look as the Venues / Bills shortcuts it sits with.
  shortcut: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: T.card,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 12,
    ...appSoftShadow,
  },
  shortcutIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: T.amberSoft },
  shortcutTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.ink },
  shortcutHint: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
});
