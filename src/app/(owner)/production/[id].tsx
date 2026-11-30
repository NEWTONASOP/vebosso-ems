// ============================================================================
// VEBOSSO EMS — One Production category
// Its items as photo cards, newest first, with − / + on the stock. "Add" for a
// new item (photo, name, stock); tap a card to change or delete it.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Snackbar, Text } from 'react-native-paper';
import { ProductionItemGrid, useStockStepper } from '../../../components/ProductionItems';
import { ProductionItemSheet } from '../../../components/ProductionItemSheet';
import { SmoothTextInput as TextInput } from '../../../components/SmoothTextInput';
import { AppTheme as T, screenChrome } from '../../../constants/theme';
import { fetchProductionCategories, fetchProductionItems } from '../../../lib/production';
import { ProductionCategory, ProductionItem } from '../../../types/database';

export default function ProductionCategoryScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [category, setCategory] = useState<ProductionCategory | null>(null);
  const [categories, setCategories] = useState<ProductionCategory[]>([]);
  const [items, setItems] = useState<ProductionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [snack, setSnack] = useState('');
  const [query, setQuery] = useState('');
  const [sheetFor, setSheetFor] = useState<ProductionItem | 'new' | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    const [cats, list] = await Promise.all([fetchProductionCategories(), fetchProductionItems(id)]);
    if (cats.success) {
      setCategories(cats.data);
      setCategory(cats.data.find((c) => c.id === id) ?? null);
    }
    if (list.success) setItems(list.data);
    setError(!cats.success ? cats.error : !list.success ? list.error : '');
    setIsLoading(false);
  }, [id]);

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

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => (q ? items.filter((it) => [it.name, it.description].some((f) => f?.toLowerCase().includes(q))) : items),
    [items, q],
  );

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(owner)/production' as any));
  const name = category?.name ?? (isLoading ? '' : 'Category');

  return (
    <View style={screenChrome.root}>
      <View style={screenChrome.headerRow}>
        <View style={styles.titleRow}>
          <Pressable onPress={goBack} style={styles.back} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <Feather name="chevron-left" size={22} color={T.ink} />
          </Pressable>
          <View style={{ flexShrink: 1 }}>
            <Text style={screenChrome.title} numberOfLines={1}>
              {name}
            </Text>
            <Text style={screenChrome.subtitle}>
              {isLoading ? 'Loading…' : `${items.length} ${items.length === 1 ? 'item' : 'items'}`}
            </Text>
          </View>
        </View>
        {category ? (
          <Pressable
            style={({ pressed }) => [screenChrome.primaryPill, pressed && { opacity: 0.9 }]}
            onPress={() => setSheetFor('new')}
            accessibilityRole="button"
            accessibilityLabel="Add item"
          >
            <Feather name="plus" size={16} color={T.white} />
            <Text style={screenChrome.primaryPillText}>Item</Text>
          </Pressable>
        ) : null}
      </View>

      {items.length > 0 ? (
        <View style={styles.searchWrap}>
          <Feather name="search" size={16} color={T.mute} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={`Search ${name}…`}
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
        ) : !category ? (
          <Empty title="Category not found" sub="It may have been removed." />
        ) : items.length === 0 ? (
          <Empty title="No items yet" sub="Tap “Item” to add one: a photo, a name and how many there are." />
        ) : shown.length === 0 ? (
          <Empty title="No matches" sub="Try a different search." />
        ) : (
          <ProductionItemGrid items={shown} onOpen={setSheetFor} onStep={step} />
        )}
      </ScrollView>

      {sheetFor && category ? (
        <ProductionItemSheet
          item={sheetFor === 'new' ? null : sheetFor}
          categoryId={category.id}
          categories={categories}
          onDismiss={() => setSheetFor(null)}
          onSaved={(saved, isNew) => {
            // Moved to another category: it leaves this list.
            if (saved.category_id !== category.id) {
              setItems((list) => list.filter((x) => x.id !== saved.id));
              setSnack(`Moved to ${categories.find((c) => c.id === saved.category_id)?.name ?? 'another category'}`);
              return;
            }
            setItems((list) => (isNew ? [saved, ...list] : list.map((x) => (x.id === saved.id ? saved : x))));
            setSnack(isNew ? `${saved.name} added` : 'Saved');
          }}
          onDeleted={(itemId) => {
            setItems((list) => list.filter((x) => x.id !== itemId));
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
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  back: { width: 32, height: 40, justifyContent: 'center', marginLeft: -8 },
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
