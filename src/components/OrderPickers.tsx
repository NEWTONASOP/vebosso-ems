// ============================================================================
// VEBOSSO EMS — Pickers used while making an order (owner)
//   BillPickerSheet        which bill the order is for
//   ProductionPickerSheet  what goes from Production, each with how many
//   PeoplePickerSheet      who the order is shared with
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { KIND_TAB } from '../lib/bills';
import { imageThumb } from '../lib/cloudinary';
import { categoryPath, childrenOf, fetchProductionCategories, fetchProductionItems, qtyText, withDescendants } from '../lib/production';
import { fetchBillsForOrder, fetchOrderPeople, type BillForOrder } from '../lib/productionOrders';
import { BillKind, ProductionCategory, ProductionItem, Profile } from '../types/database';
import { SheetFrame } from './SheetFrame';
import { SmoothTextInput as TextInput } from './SmoothTextInput';

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (t: string) => void; placeholder: string }) {
  return (
    <View style={styles.search}>
      <Feather name="search" size={15} color={T.mute} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={T.mute}
        style={styles.searchInput}
        autoCorrect={false}
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={8} accessibilityLabel="Clear search">
          <Feather name="x" size={15} color={T.mute} />
        </Pressable>
      ) : null}
    </View>
  );
}

const has = (q: string, ...fields: (string | null | undefined)[]) => fields.some((f) => f?.toLowerCase().includes(q));

// ---------------------------------------------------------------------------

const KINDS: BillKind[] = ['client', 'estimate', 'package'];

/**
 * Saved bills (not drafts or trash), one kind at a time — client bills first.
 * Upcoming events first (soonest on top), then past ones (latest on top), as
 * on the Bills screen. Each row: the client, the bill number and the date.
 */
export function BillPickerSheet({ onDismiss, onPick }: { onDismiss: () => void; onPick: (bill: BillForOrder) => void }) {
  const [bills, setBills] = useState<BillForOrder[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<BillKind>('client');

  useEffect(() => {
    void fetchBillsForOrder().then((res) => {
      if (!res.success) return setError(res.error);
      const today = format(new Date(), 'yyyy-MM-dd');
      const list = [...res.data];
      list.sort((a, b) => {
        const ad = a.function_date;
        const bd = b.function_date;
        if (ad && bd) {
          const aUp = ad >= today;
          const bUp = bd >= today;
          if (aUp !== bUp) return aUp ? -1 : 1;
          if (ad !== bd) return (ad < bd) === aUp ? -1 : 1;
        } else if (ad || bd) {
          return ad ? -1 : 1;
        }
        return a.created_at < b.created_at ? 1 : -1;
      });
      setBills(list);
    });
  }, []);

  const q = query.trim().toLowerCase();
  const ofKind = useMemo(() => (bills ?? []).filter((b) => b.kind === kind), [bills, kind]);
  const shown = useMemo(
    () => ofKind.filter((b) => !q || has(q, b.number, b.client_name, b.venue, b.phone, b.event_type)),
    [ofKind, q],
  );

  return (
    <SheetFrame visible onDismiss={onDismiss} title="Link bill" subtitle="Client and event details, without prices" icon="file-text">
      <View style={styles.kinds}>
        {KINDS.map((k) => (
          <Pressable
            key={k}
            onPress={() => setKind(k)}
            style={[styles.kindBtn, kind === k && styles.kindOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: kind === k }}
          >
            <Text style={[styles.kindText, kind === k && styles.kindTextOn]} numberOfLines={1}>
              {KIND_TAB[k]}
            </Text>
          </Pressable>
        ))}
      </View>
      <SearchBox value={query} onChange={setQuery} placeholder="Client, bill number, venue…" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!bills && !error ? <ActivityIndicator color={T.charcoal} style={{ marginVertical: 24 }} /> : null}
      {bills && !shown.length ? <Text style={styles.empty}>{q ? 'No matches' : `No ${KIND_TAB[kind].toLowerCase()}`}</Text> : null}
      {shown.slice(0, 100).map((b) => (
        <Pressable key={b.id} onPress={() => onPick(b)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {b.client_name || 'No name'}
            </Text>
            <Text style={styles.rowMeta} numberOfLines={1}>
              {[b.number, b.function_date ? format(parseISO(b.function_date), 'd MMM yyyy') : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Feather name="chevron-right" size={16} color={T.mute} />
        </Pressable>
      ))}
    </SheetFrame>
  );
}

// ---------------------------------------------------------------------------

/**
 * Categories first; tap one for its items. Each item has its quantity right on
 * the row (− / + or type it); picks stay while moving between categories.
 * Search looks through every item. Shows what is in stock; asking for more
 * than that is allowed but marked.
 */
export function ProductionPickerSheet({
  onDismiss,
  onAdd,
  busy,
}: {
  onDismiss: () => void;
  onAdd: (picks: { item: ProductionItem; qty: number }[]) => void;
  busy: boolean;
}) {
  const [categories, setCategories] = useState<ProductionCategory[]>([]);
  const [items, setItems] = useState<ProductionItem[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [openCategory, setOpenCategory] = useState<ProductionCategory | null>(null);
  // Picked items → quantity as typed. Not in here = not picked.
  const [picked, setPicked] = useState<Record<string, string>>({});

  useEffect(() => {
    void Promise.all([fetchProductionCategories(), fetchProductionItems()]).then(([c, i]) => {
      if (c.success) setCategories(c.data);
      if (i.success) setItems(i.data);
      else setError(i.error);
    });
  }, []);

  const q = query.trim().toLowerCase();
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name ?? '';
  // Searching: matching items from every category. Otherwise the open category's items.
  const shownItems = useMemo(() => {
    if (!items) return [];
    const byName = (a: ProductionItem, b: ProductionItem) => a.name.localeCompare(b.name);
    if (q) {
      const nameOf = (id: string) => categories.find((c) => c.id === id)?.name ?? '';
      return items.filter((it) => has(q, it.name, nameOf(it.category_id))).sort(byName);
    }
    if (openCategory) return items.filter((it) => it.category_id === openCategory.id).sort(byName);
    return [];
  }, [items, q, openCategory, categories]);

  const setQty = (id: string, value: string | null) =>
    setPicked((p) => {
      const next = { ...p };
      if (value === null) delete next[id];
      else next[id] = value;
      return next;
    });
  const step = (it: ProductionItem, delta: number) => {
    const n = (parseInt(picked[it.id] ?? '0', 10) || 0) + delta;
    setQty(it.id, n > 0 ? String(n) : null);
  };

  const picks = (items ?? [])
    .filter((it) => picked[it.id] !== undefined)
    .map((item) => ({ item, qty: parseInt(picked[item.id], 10) }));
  const invalid = picks.some((p) => !Number.isInteger(p.qty) || p.qty < 1);
  // A folder's counts include everything inside it, however deep (087).
  const insideOf = (categoryId: string) => withDescendants(categories, categoryId);
  const pickedIn = (categoryId: string) => {
    const ids = insideOf(categoryId);
    return picks.filter((p) => ids.has(p.item.category_id)).length;
  };
  // The folders shown: inside the open one, or the top level.
  const folders = childrenOf(categories, openCategory?.id ?? null);
  const parentOfOpen = openCategory?.parent_id ? categories.find((c) => c.id === openCategory.parent_id) ?? null : null;

  const itemRow = (it: ProductionItem) => {
    const typed = picked[it.id];
    const on = typed !== undefined;
    const qty = on ? parseInt(typed, 10) : 0;
    const over = on && Number.isInteger(qty) && qty > it.stock;
    return (
      <View key={it.id} style={[styles.row, on && styles.rowOn]}>
        {it.photo ? (
          <Image source={{ uri: imageThumb(it.photo, 120) }} style={styles.thumb} contentFit="cover" />
        ) : (
          <View style={[styles.thumb, styles.noThumb]}>
            <Feather name="image" size={14} color={T.mute} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {it.name}
          </Text>
          <Text style={[styles.rowMeta, over && { color: T.coral }]} numberOfLines={1}>
            {q ? `${categoryName(it.category_id)} · ` : ''}
            {qtyText(it.stock, it.unit)} in stock{over ? ' · not enough' : ''}
          </Text>
        </View>
        <View style={styles.stepper}>
          <Pressable
            onPress={() => step(it, -1)}
            disabled={!on}
            hitSlop={4}
            style={[styles.stepBtn, !on && { opacity: 0.35 }]}
            accessibilityLabel={`One less ${it.name}`}
          >
            <Feather name="minus" size={14} color={T.ink} />
          </Pressable>
          <TextInput
            value={typed ?? ''}
            // Empty (or 0) means not picked.
            onChangeText={(t) => {
              const digits = t.replace(/[^\d]/g, '');
              setQty(it.id, digits === '' ? null : digits);
            }}
            onBlur={() => {
              if (picked[it.id] !== undefined && !(parseInt(picked[it.id], 10) > 0)) setQty(it.id, null);
            }}
            placeholder="0"
            placeholderTextColor={T.mute}
            keyboardType="number-pad"
            maxLength={6}
            style={[styles.qty, on && styles.qtyOn]}
            selectTextOnFocus
            accessibilityLabel={`Quantity of ${it.name}`}
          />
          <Pressable onPress={() => step(it, 1)} hitSlop={4} style={styles.stepBtn} accessibilityLabel={`One more ${it.name}`}>
            <Feather name="plus" size={14} color={T.ink} />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      // Inside a folder, the back button goes up one level.
      onBack={openCategory ? () => setOpenCategory(parentOfOpen) : undefined}
      title={openCategory && !q ? openCategory.name : 'Add from stock'}
      subtitle={openCategory && !q ? 'Set the quantity of each item' : 'Choose a category'}
      icon="package"
      footer={
        <Pressable
          style={[styles.primary, (!picks.length || invalid || busy) && { opacity: 0.5 }]}
          onPress={() => onAdd(picks)}
          disabled={!picks.length || invalid || busy}
        >
          {busy ? (
            <ActivityIndicator color={T.white} />
          ) : (
            <Text style={styles.primaryText}>
              {picks.length ? `Add ${picks.length} ${picks.length === 1 ? 'item' : 'items'}` : 'Select items'}
            </Text>
          )}
        </Pressable>
      }
    >
      <SearchBox value={query} onChange={setQuery} placeholder="Search all stock…" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!items && !error ? <ActivityIndicator color={T.charcoal} style={{ marginVertical: 24 }} /> : null}

      {items && q ? (
        shownItems.length ? shownItems.map(itemRow) : <Text style={styles.empty}>No matches</Text>
      ) : items ? (
        <>
          {openCategory ? (
            <Pressable onPress={() => setOpenCategory(parentOfOpen)} style={styles.backRow} hitSlop={6} accessibilityRole="button">
              <Feather name="chevron-left" size={16} color={T.blue} />
              <Text style={styles.backText}>{parentOfOpen ? categoryPath(categories, parentOfOpen.id) : 'All categories'}</Text>
            </Pressable>
          ) : null}
          {folders.map((c) => {
            const ids = insideOf(c.id);
            const count = items.filter((it) => ids.has(it.category_id)).length;
            const cover = items.find((it) => ids.has(it.category_id) && it.photo)?.photo;
            const n = pickedIn(c.id);
            return (
              <Pressable
                key={c.id}
                onPress={() => setOpenCategory(c)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}, ${count} items`}
              >
                {cover ? (
                  <Image source={{ uri: imageThumb(cover, 120) }} style={styles.thumb} contentFit="cover" />
                ) : (
                  <View style={[styles.thumb, styles.noThumb]}>
                    <Feather name={openCategory ? 'folder' : 'package'} size={14} color={T.mute} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {c.name}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {count} {count === 1 ? 'item' : 'items'}
                    {n ? ` · ${n} selected` : ''}
                  </Text>
                </View>
                <Feather name="chevron-right" size={16} color={T.mute} />
              </Pressable>
            );
          })}
          {openCategory ? shownItems.map(itemRow) : null}
          {openCategory && !shownItems.length && !folders.length ? <Text style={styles.empty}>Nothing in here yet</Text> : null}
          {!openCategory && !folders.length ? <Text style={styles.empty}>No stock items yet</Text> : null}
        </>
      ) : null}
    </SheetFrame>
  );
}

// ---------------------------------------------------------------------------

type Person = Pick<Profile, 'id' | 'full_name' | 'role' | 'department'>;

export function PeoplePickerSheet({
  selected,
  onDismiss,
  onSave,
  busy,
}: {
  selected: string[];
  onDismiss: () => void;
  onSave: (ids: string[]) => void;
  busy: boolean;
}) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(selected));

  useEffect(() => {
    void fetchOrderPeople().then((res) => (res.success ? setPeople(res.data) : setError(res.error)));
  }, []);

  const q = query.trim().toLowerCase();
  const shown = (people ?? []).filter((p) => !q || has(q, p.full_name, p.department));
  const flip = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title="Assign to"
      subtitle="They'll see it in their app"
      icon="users"
      footer={
        <Pressable style={[styles.primary, busy && { opacity: 0.5 }]} onPress={() => onSave([...chosen])} disabled={busy}>
          {busy ? <ActivityIndicator color={T.white} /> : <Text style={styles.primaryText}>Done</Text>}
        </Pressable>
      }
    >
      <SearchBox value={query} onChange={setQuery} placeholder="Search people…" />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!people && !error ? <ActivityIndicator color={T.charcoal} style={{ marginVertical: 24 }} /> : null}
      {shown.map((p) => {
        const on = chosen.has(p.id);
        return (
          <Pressable key={p.id} onPress={() => flip(p.id)} style={[styles.row, on && styles.rowOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {p.full_name}
              </Text>
              <Text style={styles.rowMeta} numberOfLines={1}>
                {[p.role === 'manager' ? 'Manager' : 'Member', p.department].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Feather name={on ? 'check-square' : 'square'} size={20} color={on ? T.ink : T.mute} />
          </Pressable>
        );
      })}
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 14,
    paddingHorizontal: 12,
    backgroundColor: T.soft,
    marginBottom: 8,
  },
  searchInput: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, color: T.ink },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginVertical: 8 },
  kinds: { flexDirection: 'row', backgroundColor: T.soft2, borderRadius: 12, padding: 3, gap: 3, marginBottom: 8 },
  kindBtn: { flex: 1, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  kindOn: { backgroundColor: T.card },
  kindText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  kindTextOn: { color: T.ink },
  empty: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center', marginVertical: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 12 },
  rowOn: { backgroundColor: T.soft },
  pressed: { backgroundColor: T.soft },
  rowTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 14.5, color: T.ink },
  rowMeta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  thumb: { width: 40, height: 40, borderRadius: 10, backgroundColor: T.soft2 },
  noThumb: { alignItems: 'center', justifyContent: 'center' },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', paddingVertical: 6, marginBottom: 2 },
  backText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.blue },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepBtn: { width: 30, height: 32, borderRadius: 9, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  qtyOn: { borderColor: T.charcoal },
  qty: {
    width: 48,
    height: 32,
    paddingVertical: 0,
    paddingHorizontal: 2,
    textAlignVertical: 'center',
    includeFontPadding: false,
    borderRadius: 10,
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.soft2,
    textAlign: 'center',
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: T.ink,
  },
  primary: { height: 48, borderRadius: 999, backgroundColor: T.charcoal, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
});
