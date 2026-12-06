// ============================================================================
// VEBOSSO EMS — Owner Production
// Stock: the godown's stock, category by category (Flower, Machines…). Tap a
// category for its folders and items; the search box looks through every item.
// Orders: what goes to each event, made from a bill and shared with people
// (081). Owner only.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Snackbar, Text } from 'react-native-paper';
import { OrdersList } from '../../../components/OrdersList';
import { CategoryRows, useCategoryEditor } from '../../../components/ProductionCategoryRows';
import { ProductionItemGrid, useStockStepper } from '../../../components/ProductionItems';
import { ProductionItemSheet } from '../../../components/ProductionItemSheet';
import { SmoothTextInput as TextInput } from '../../../components/SmoothTextInput';
import { AppTheme as T, screenChrome } from '../../../constants/theme';
import { categoryPath, childrenOf, fetchProductionCategories, fetchProductionItems } from '../../../lib/production';
import { createOrder, fetchOrderPeople, fetchOrders, type OrderSummary } from '../../../lib/productionOrders';
import { ProductionCategory, ProductionItem } from '../../../types/database';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function ProductionScreen() {
  const router = useRouter();
  const [categories, setCategories] = useState<ProductionCategory[]>([]);
  const [items, setItems] = useState<ProductionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [snack, setSnack] = useState('');
  const [query, setQuery] = useState('');
  const [openItem, setOpenItem] = useState<ProductionItem | null>(null);
  const [tab, setTab] = useState<'stock' | 'orders'>('stock');
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const [cats, all, ords, people] = await Promise.all([
      fetchProductionCategories(),
      fetchProductionItems(),
      fetchOrders(),
      fetchOrderPeople(),
    ]);
    if (cats.success) setCategories(cats.data);
    if (all.success) setItems(all.data);
    if (ords.success) setOrders(ords.data);
    if (people.success) setNames(Object.fromEntries(people.data.map((x) => [x.id, x.full_name])));
    setError(!cats.success ? cats.error : !all.success ? all.error : !ords.success ? ords.error : '');
    setIsLoading(false);
  }, []);

  const newOrder = async () => {
    setCreating(true);
    const res = await createOrder();
    setCreating(false);
    if (!res.success) return setSnack(res.error);
    router.push(`/(owner)/production/order/${res.data.id}` as any);
  };

  // Back from a category or an order: counts, covers and stock may have changed.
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

  const step = useStockStepper(setItems, setSnack);

  const categoryName = (id: string) => categoryPath(categories, id) || null;
  const editor = useCategoryEditor({ all: categories, items, setCategories, onSnack: setSnack });
  const topLevel = useMemo(() => childrenOf(categories, null), [categories]);

  const q = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      q
        ? items.filter((it) =>
            [it.name, it.description, categoryPath(categories, it.category_id)].some((f) => f?.toLowerCase().includes(q)),
          )
        : [],
    [items, categories, q],
  );

  return (
    <View style={screenChrome.root}>
      <View style={screenChrome.headerRow}>
        <View style={{ flexShrink: 1 }}>
          <Text style={screenChrome.title}>Production</Text>
          <Text style={screenChrome.subtitle}>
            {isLoading
              ? 'Loading…'
              : tab === 'orders'
                ? `${plural(orders.filter((o) => o.status === 'shared').length, 'order', 'orders')} to dispatch`
                : `${plural(items.length, 'item', 'items')} · ${plural(categories.length, 'category', 'categories')}`}
          </Text>
        </View>
        <Pressable
          style={({ pressed }) => [screenChrome.primaryPill, (pressed || creating) && { opacity: 0.9 }]}
          onPress={() => (tab === 'orders' ? void newOrder() : editor.startAdd(null))}
          disabled={creating}
          accessibilityRole="button"
          accessibilityLabel={tab === 'orders' ? 'New order' : 'Add category'}
        >
          {creating ? <ActivityIndicator size="small" color={T.white} /> : <Feather name="plus" size={16} color={T.white} />}
          <Text style={screenChrome.primaryPillText}>{tab === 'orders' ? 'Order' : 'Category'}</Text>
        </Pressable>
      </View>

      <View style={[screenChrome.segmentTrack, styles.segment]}>
        {(['stock', 'orders'] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={[screenChrome.segmentBtn, tab === t && screenChrome.segmentBtnActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
          >
            <Text style={[screenChrome.segmentText, tab === t && screenChrome.segmentTextActive]}>
              {t === 'stock' ? 'Stock' : 'Orders'}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === 'stock' ? (
      <View style={styles.searchWrap}>
        <Feather name="search" size={16} color={T.mute} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search all items…"
          placeholderTextColor={T.mute}
          style={styles.search}
          autoCorrect={false}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
            <Feather name="x" size={16} color={T.mute} />
          </Pressable>
        ) : null}
      </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {isLoading ? (
          <ActivityIndicator color={T.charcoal} style={{ marginTop: 40 }} />
        ) : tab === 'orders' ? (
          orders.length ? (
            <OrdersList orders={orders} names={names} onOpen={(o) => router.push(`/(owner)/production/order/${o.id}` as any)} />
          ) : (
            <Empty title="No orders yet" sub="Tap “Order”, link the bill, add items and assign it." />
          )
        ) : q ? (
          matches.length ? (
            <ProductionItemGrid items={matches} onOpen={setOpenItem} onStep={step} categoryNameOf={categoryName} />
          ) : (
            <Empty title="No matches" sub="Try a different search." />
          )
        ) : topLevel.length === 0 ? (
          <Empty title="No categories yet" sub="Add one, like Flower or Machines, then add items to it." />
        ) : (
          <CategoryRows
            list={topLevel}
            all={categories}
            items={items}
            onOpen={(c) => router.push(`/(owner)/production/${c.id}` as any)}
            onRename={editor.startRename}
            onRemove={editor.remove}
          />
        )}
      </ScrollView>

      {editor.sheet}

      {openItem ? (
        <ProductionItemSheet
          item={openItem}
          categoryId={openItem.category_id}
          categories={categories}
          onDismiss={() => setOpenItem(null)}
          onSaved={(saved) => setItems((list) => list.map((x) => (x.id === saved.id ? saved : x)))}
          onDeleted={(id) => {
            setItems((list) => list.filter((x) => x.id !== id));
            setSnack('Item deleted');
          }}
        />
      ) : null}

      <Snackbar visible={!!snack} onDismiss={() => setSnack('')} duration={3000} wrapperStyle={{ marginBottom: 90 }}>
        {snack}
      </Snackbar>
    </View>
  );
}

function Empty({ title, sub }: { title: string; sub: string }) {
  return (
    <View style={styles.empty}>
      <Feather name="package" size={24} color={T.mute} />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptySub}>{sub}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  segment: { marginHorizontal: 20, marginBottom: 12 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    borderRadius: 16,
    paddingHorizontal: 14,
    marginHorizontal: 20,
    marginBottom: 12,
    ...screenChrome.card,
  },
  search: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, color: T.ink },
  body: { paddingHorizontal: 20, paddingBottom: 130 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 10 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 48, paddingHorizontal: 20 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink, marginTop: 4 },
  emptySub: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center' },
});
