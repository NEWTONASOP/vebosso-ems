// ============================================================================
// VEBOSSO EMS — Owner Production
// Stock: the godown's stock, category by category (Flower, Machines…). Tap a
// category for its items; the search box looks through every item.
// Orders: what goes to each event, made from a bill and shared with people
// (081). Owner only.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Menu, Snackbar, Text } from 'react-native-paper';
import { OrdersList } from '../../../components/OrdersList';
import { PaperOutlinedField } from '../../../components/PaperOutlinedField';
import { ProductionItemGrid, useStockStepper } from '../../../components/ProductionItems';
import { ProductionItemSheet } from '../../../components/ProductionItemSheet';
import { SheetFrame } from '../../../components/SheetFrame';
import { SmoothTextInput as TextInput } from '../../../components/SmoothTextInput';
import { AppTheme as T, screenChrome } from '../../../constants/theme';
import { Alert } from '../../../lib/alert';
import { imageThumb } from '../../../lib/cloudinary';
import {
  addProductionCategory,
  deleteProductionCategory,
  fetchProductionCategories,
  fetchProductionItems,
  renameProductionCategory,
} from '../../../lib/production';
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
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Adding (no id) or renaming (id) a category.
  const [naming, setNaming] = useState<{ id: string | null; text: string } | null>(null);
  const [savingName, setSavingName] = useState(false);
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

  const byCategory = useMemo(() => {
    const map = new Map<string, ProductionItem[]>();
    for (const it of items) map.set(it.category_id, [...(map.get(it.category_id) ?? []), it]);
    return map;
  }, [items]);

  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name ?? null;

  const q = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      q
        ? items.filter((it) =>
            [it.name, it.description, categories.find((c) => c.id === it.category_id)?.name].some((f) => f?.toLowerCase().includes(q)),
          )
        : [],
    [items, categories, q],
  );

  const saveName = async () => {
    if (!naming) return;
    setSavingName(true);
    const res = naming.id ? await renameProductionCategory(naming.id, naming.text) : await addProductionCategory(naming.text);
    setSavingName(false);
    if (!res.success) return setSnack(res.error);
    setCategories((list) =>
      [...list.filter((c) => c.id !== res.data.id), res.data].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setSnack(naming.id ? 'Renamed' : `${res.data.name} added`);
    setNaming(null);
  };

  const confirmDelete = (c: ProductionCategory) => {
    const count = byCategory.get(c.id)?.length ?? 0;
    if (count) {
      Alert.alert(`${c.name} has ${plural(count, 'item', 'items')}`, 'Delete the items in it first, then remove the category.');
      return;
    }
    Alert.alert(`Remove ${c.name}?`, 'This category has no items.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteProductionCategory(c.id);
          if (!res.success) return setSnack(res.error);
          setCategories((list) => list.filter((x) => x.id !== c.id));
          setSnack(`${c.name} removed`);
        },
      },
    ]);
  };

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
          onPress={() => (tab === 'orders' ? void newOrder() : setNaming({ id: null, text: '' }))}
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
        ) : categories.length === 0 ? (
          <Empty title="No categories yet" sub="Add one, like Flower or Machines, then add items to it." />
        ) : (
          categories.map((c) => {
            const list = byCategory.get(c.id) ?? [];
            const cover = list.find((it) => it.photo)?.photo;
            return (
              <Pressable
                key={c.id}
                onPress={() => router.push(`/(owner)/production/${c.id}` as any)}
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}, ${plural(list.length, 'item', 'items')}`}
              >
                {cover ? (
                  <Image source={{ uri: imageThumb(cover, 120) }} style={styles.cover} contentFit="cover" />
                ) : (
                  <View style={[styles.cover, styles.coverEmpty]}>
                    <Feather name="package" size={18} color={T.mute} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {c.name}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {list.length ? plural(list.length, 'item', 'items') : 'No items yet'}
                  </Text>
                </View>
                <Menu
                  visible={menuFor === c.id}
                  onDismiss={() => setMenuFor(null)}
                  anchor={
                    <Pressable onPress={() => setMenuFor(c.id)} style={styles.more} hitSlop={6} accessibilityLabel={`More for ${c.name}`}>
                      <Feather name="more-vertical" size={16} color={T.ink} />
                    </Pressable>
                  }
                  contentStyle={styles.menu}
                >
                  <Menu.Item
                    leadingIcon="pencil-outline"
                    title="Rename"
                    onPress={() => {
                      setMenuFor(null);
                      setNaming({ id: c.id, text: c.name });
                    }}
                  />
                  <Menu.Item
                    leadingIcon="trash-can-outline"
                    title="Remove category"
                    titleStyle={{ color: T.coral }}
                    onPress={() => {
                      setMenuFor(null);
                      confirmDelete(c);
                    }}
                  />
                </Menu>
                <Feather name="chevron-right" size={18} color={T.mute} />
              </Pressable>
            );
          })
        )}
      </ScrollView>

      {naming ? (
        <SheetFrame
          visible
          onDismiss={() => setNaming(null)}
          title={naming.id ? 'Rename category' : 'Add a category'}
          subtitle="Like Flower, Machines or Welcome boards"
          icon="package"
          footer={
            <Pressable style={styles.saveBtn} onPress={() => void saveName()} disabled={savingName}>
              {savingName ? <ActivityIndicator color={T.white} /> : <Text style={styles.saveText}>{naming.id ? 'Save' : 'Add category'}</Text>}
            </Pressable>
          }
        >
          <PaperOutlinedField
            label="Category name"
            value={naming.text}
            onChangeText={(t) => setNaming({ id: naming.id, text: t })}
            maxLength={80}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void saveName()}
          />
        </SheetFrame>
      ) : null}

      {openItem ? (
        <ProductionItemSheet
          item={openItem}
          categoryId={openItem.category_id}
          categoryName={categoryName(openItem.category_id) ?? ''}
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginBottom: 10,
    ...screenChrome.card,
  },
  cover: { width: 48, height: 48, borderRadius: 12, backgroundColor: T.soft },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  rowName: { fontFamily: 'Inter_700Bold', fontSize: 15.5, color: T.ink },
  rowMeta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  more: { width: 32, height: 32, borderRadius: 11, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  menu: { backgroundColor: T.card, borderRadius: 14 },
  saveBtn: { height: 48, borderRadius: 999, backgroundColor: T.charcoal, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 48, paddingHorizontal: 20 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink, marginTop: 4 },
  emptySub: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center' },
});
