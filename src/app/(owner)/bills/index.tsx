// ============================================================================
// VEBOSSO EMS — Bills (list)
// VEBOSSO | Navgrah, then Estimates | Client bills, filtered by status, with
// drafts and trash. The brand picked here is the one new bills are made for.
// Shared
// by the owner (a tab) and anyone given Bills (opened from their home). Only
// the owner sees the completed-bills total.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { addDays, format, parseISO } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SmoothTextInput as TextInput } from '../../../components/SmoothTextInput';
import { Menu, Snackbar, Text } from 'react-native-paper';
import { BillSettingsSheet } from '../../../components/BillSettingsSheet';
import { AppTheme as T, appSoftShadow, screenChrome } from '../../../constants/theme';
import { rupees } from '../../../lib/accounts';
import { BRAND_KEYS, BRANDS, brandOf } from '../../../lib/billBrands';
import { BILL_STATUS_TONE, BillSummary, billTotals, completePastBills, fetchBills, KIND_LABEL, KIND_TAB, printState, setBillListOrder, STATUS_LABEL } from '../../../lib/bills';
import { useMyAccess } from '../../../lib/accessRules';
import { syncBillAlarms } from '../../../lib/billAlarms';
import { useFeatureBase } from '../../../lib/featureAccess';
import { useAuthStore } from '../../../store/authStore';
import { BillBrand, BillKind, BillStatus } from '../../../types/database';
import { ShowMore, usePaged } from '../../../components/ShowMore';

type Filter = 'all' | BillStatus;
type Sort = 'function' | 'recent' | 'edited';

const SORTS: { key: Sort; label: string; icon: keyof typeof Feather.glyphMap }[] = [
  { key: 'function', label: 'Function date', icon: 'calendar' },
  { key: 'recent', label: 'Recently created', icon: 'plus-circle' },
  { key: 'edited', label: 'Recently edited', icon: 'edit-3' },
];

/** `hex` mixed into white: 0 is white, 1 is the colour itself. */
function tint(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(255 + (c - 255) * amount).toString(16).padStart(2, '0');
  return `#${mix(n >> 16)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}

/**
 * The whole screen takes the open tab's colours, so it is clear which one is
 * open: estimates in black and white (like their PDF), client bills in the
 * brand's colours (like theirs), packages in gold — the brands' own colours
 * are too close to each other to tell packages from client bills.
 */
const PACKAGE_GOLD = '#B7791F';
function kindLook(k: BillKind, brand: BillBrand) {
  const t = BRANDS[brand];
  // Strong enough to see at a glance; the white cards, chips and search stand out on it.
  // The trough is the fill colour see-through, so it stays a darker shade of the background.
  if (k === 'estimate') return { bg: '#D9DCE2', trough: 'rgba(27,30,36,0.12)', fill: T.charcoal, ink: T.white };
  if (k === 'client') return { bg: t.colors[2], trough: `${t.primary}26`, fill: t.primary, ink: T.white };
  return { bg: tint(PACKAGE_GOLD, 0.32), trough: `${PACKAGE_GOLD}33`, fill: PACKAGE_GOLD, ink: T.white };
}

const FILTERS: Record<BillKind, Filter[]> = {
  estimate: ['all', 'draft', 'trash'],
  client: ['all', 'pending', 'completed', 'draft', 'trash'],
  // Packages are completed like client bills (086).
  package: ['all', 'pending', 'completed', 'draft', 'trash'],
};

// Remembered while the app is open, so coming back to Bills keeps the brand.
// Bills opens on Navgrah.
const remembered: { brand: BillBrand; sort: Sort } = { brand: 'navgrah', sort: 'function' };
const rememberBrand = (b: BillBrand) => {
  remembered.brand = b;
};

export default function BillsScreen() {
  const router = useRouter();
  const base = useFeatureBase('bills');
  const access = useMyAccess('bills');
  const isOwner = useAuthStore((s) => s.profile?.role === 'owner');
  const [brand, setBrandState] = useState<BillBrand>(() => remembered.brand);
  const setBrand = (b: BillBrand) => {
    rememberBrand(b);
    setBrandState(b);
  };
  // Brands this person's rules let them see; the owner sees both.
  const brandsShown = useMemo(() => BRAND_KEYS.filter((b) => access.canSeeBrand(b)), [access]);
  const [sort, setSortState] = useState<Sort>(() => remembered.sort);
  const [sortMenu, setSortMenu] = useState(false);
  const setSort = (s: Sort) => {
    remembered.sort = s;
    setSortState(s);
  };
  const [kind, setKind] = useState<BillKind>('estimate');
  const [filter, setFilter] = useState<Filter>('all');
  const [bills, setBills] = useState<BillSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [snack, setSnack] = useState('');

  const apply = useCallback((res: Awaited<ReturnType<typeof fetchBills>>) => {
    if (res.success) {
      setBills(res.data);
      setError('');
      // Event alarms on this (owner's) phone follow the bills just loaded.
      const role = useAuthStore.getState().profile?.role;
      if (role === 'owner') void syncBillAlarms(role, res.data);
    } else setError(res.error);
    setIsLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      // Past events move to Completed first (086), then the list loads.
      completePastBills()
        .then(() => fetchBills())
        .then((res) => active && apply(res));
      return () => {
        active = false;
      };
    }, [apply])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    apply(await fetchBills());
    setRefreshing(false);
  };

  // Someone limited to one brand lands on it, not on an empty other tab.
  useEffect(() => {
    if (!access.loading && brandsShown.length > 0 && !brandsShown.includes(brand)) setBrand(brandsShown[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access.loading, brandsShown, brand]);

  const ofBrand = useMemo(() => bills.filter((b) => brandOf(b) === brand), [bills, brand]);
  const ofKind = useMemo(() => ofBrand.filter((b) => b.kind === kind), [ofBrand, kind]);

  // Owner only: every completed client bill of this brand, all time.
  const completed = useMemo(() => {
    const done = ofBrand.filter((b) => b.kind === 'client' && b.status === 'completed');
    return { count: done.length, total: done.reduce((sum, b) => sum + billTotals(b).total, 0) };
  }, [ofBrand]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0 };
    for (const b of ofKind) {
      c[b.status] = (c[b.status] ?? 0) + 1;
      if (b.status !== 'draft' && b.status !== 'trash') c.all++;
    }
    return c;
  }, [ofKind]);

  const today = format(new Date(), 'yyyy-MM-dd');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ofKind
      .filter((b) => (filter === 'all' ? b.status !== 'draft' && b.status !== 'trash' : b.status === filter))
      .filter(
        (b) =>
          !q ||
          [b.number, b.client_name, b.venue, b.phone, b.event_type].some((f) => f?.toLowerCase().includes(q))
      )
      // Function date: nearest upcoming first (today included); then past
      // functions, most recent first; bills without a date last, newest edit
      // first. Or by when the bill was created / last edited, newest first.
      .sort((a, b) => {
        if (sort === 'recent') return a.created_at < b.created_at ? 1 : -1;
        if (sort === 'edited') return a.updated_at < b.updated_at ? 1 : -1;
        if (a.function_date && b.function_date) {
          const aUp = a.function_date >= today;
          const bUp = b.function_date >= today;
          if (aUp !== bUp) return aUp ? -1 : 1;
          if (a.function_date !== b.function_date) {
            return (a.function_date < b.function_date) === aUp ? -1 : 1;
          }
        } else if (a.function_date || b.function_date) {
          return a.function_date ? -1 : 1;
        }
        return a.updated_at < b.updated_at ? 1 : -1;
      });
  }, [ofKind, filter, query, today, sort]);
  // An open bill steps to its neighbours in this same order.
  useEffect(() => setBillListOrder(shown), [shown]);
  // A page at a time — a year of bills was slow to draw.
  const billPage = usePaged(shown, `${brand}-${kind}-${filter}-${query}-${sort}`);
  // Client bills and packages in event-date order: a line above each date
  // saying how many events it has ("Sat, 12 Dec · 3 events").
  const dayHeads = sort === 'function' && (kind === 'client' || kind === 'package');
  const perDate = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of shown) if (b.function_date) m.set(b.function_date, (m.get(b.function_date) ?? 0) + 1);
    return m;
  }, [shown]);
  const tomorrow = format(addDays(new Date(), 1), 'yyyy-MM-dd');
  const dayLabel = (d: string) =>
    d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : format(parseISO(d), 'd MMM yyyy, EEE');

  const look = kindLook(kind, brand);

  const switchKind = (k: BillKind) => {
    setKind(k);
    // Client bills and packages open on what still needs work; estimates have no Pending.
    setFilter(k === 'client' || k === 'package' ? 'pending' : 'all');
  };

  return (
    <View style={[screenChrome.root, { backgroundColor: look.bg }]}>
      <View style={screenChrome.headerRow}>
        <View style={styles.titleRow}>
          {!isOwner ? (
            <Pressable onPress={() => router.back()} style={styles.back} hitSlop={8} accessibilityLabel="Back">
              <Feather name="chevron-left" size={24} color={T.ink} />
            </Pressable>
          ) : null}
          <View style={{ flexShrink: 1 }}>
            <Text style={screenChrome.title}>Bills</Text>
            <Text style={screenChrome.subtitle}>
              {brandsShown.length === 1 ? `${BRANDS[brandsShown[0]].label} · ` : ''}Estimates, client bills and packages
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          {access.can('edit', { value: brand }) ? (
            <Pressable style={styles.iconBtn} onPress={() => setSettingsOpen(true)} accessibilityLabel="Bill settings">
              <Feather name="settings" size={17} color={T.ink} />
            </Pressable>
          ) : null}
          {access.can('add', { value: brand }) ? (
            <Pressable
              style={[styles.newBtn, { backgroundColor: look.fill }]}
              onPress={() => router.push(`${base}/new?kind=${kind}&brand=${brand}` as any)}
              accessibilityLabel={`New ${KIND_LABEL[kind].toLowerCase()}`}
            >
              <Feather name="plus" size={16} color={look.ink} />
              <Text style={[styles.newText, { color: look.ink }]}>New</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {brandsShown.length > 1 ? (
      <View style={styles.brands}>
        {BRAND_KEYS.map((k) => {
          const active = brand === k;
          const t = BRANDS[k];
          return (
            <Pressable
              key={k}
              onPress={() => setBrand(k)}
              style={[
                styles.brandBtn,
                // VEBOSSO 30% : Navgrah 70%.
                k === 'vebosso' ? styles.brandBtnSmall : styles.brandBtnBig,
                active && { backgroundColor: t.primary, borderColor: t.primary },
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${t.label} bills`}
            >
              <View style={styles.brandDots}>
                {t.colors.map((c) => (
                  <View key={c} style={[styles.brandDot, { backgroundColor: c }, active && styles.brandDotOnDark]} />
                ))}
              </View>
              <Text
                style={[styles.brandText, active && styles.brandTextActive, { flexShrink: 1 }]}
                numberOfLines={1}
                // The narrow VEBOSSO button: the name shrinks a little rather than being cut.
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      ) : null}

      {isOwner && !isLoading ? (
        <View style={styles.totalCard}>
          <View style={styles.totalIcon}>
            <Feather name="check-circle" size={15} color={T.green} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.totalLabel}>{BRANDS[brand].label} completed · all time</Text>
            <Text style={styles.totalValue}>{rupees(completed.total)}</Text>
          </View>
          <Text style={styles.totalCount}>
            {completed.count} {completed.count === 1 ? 'bill' : 'bills'}
          </Text>
        </View>
      ) : null}

      <View style={[styles.segment, { backgroundColor: look.trough }]}>
        {(['estimate', 'client', 'package'] as const).map((k) => {
          return (
            <Pressable
              key={k}
              onPress={() => switchKind(k)}
              style={[styles.segBtn, kind === k && [styles.segActive, { backgroundColor: look.fill }]]}
              accessibilityRole="tab"
              accessibilityState={{ selected: kind === k }}
            >
              <Text style={[styles.segText, kind === k && { color: look.ink }]}>
                {KIND_TAB[k]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsWrap}
        contentContainerStyle={styles.chips}
      >
        {FILTERS[kind].map((f) => {
          const active = filter === f;
          const n = counts[f] ?? 0;
          return (
            <Pressable key={f} onPress={() => setFilter(f)} style={[styles.chip, active && { backgroundColor: look.fill }]}>
              <Text style={[styles.chipText, active && { color: look.ink }]}>
                {f === 'all' ? 'All' : f === 'draft' ? 'Drafts' : STATUS_LABEL[f]}
                {n ? <Text style={[styles.chipCount, active && { color: look.ink }]}> {n}</Text> : null}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.searchRow}>
        <View style={styles.search}>
          <Feather name="search" size={16} color={T.mute} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search name, number, venue, phone"
            placeholderTextColor={T.mute}
            style={styles.searchInput}
          />
        </View>
        <Menu
          visible={sortMenu}
          onDismiss={() => setSortMenu(false)}
          anchor={
            <Pressable style={styles.sortBtn} onPress={() => setSortMenu(true)} accessibilityLabel="Sort bills">
              <Feather name="sliders" size={16} color={T.ink} />
            </Pressable>
          }
          contentStyle={{ backgroundColor: T.card }}
        >
          {SORTS.map((o) => (
            <Menu.Item
              key={o.key}
              leadingIcon={sort === o.key ? 'check' : undefined}
              title={o.label}
              titleStyle={sort === o.key ? { fontFamily: 'Inter_700Bold' } : undefined}
              onPress={() => {
                setSortMenu(false);
                setSort(o.key);
              }}
            />
          ))}
        </Menu>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {isLoading ? (
          <ActivityIndicator color={T.charcoal} style={{ marginTop: 32 }} />
        ) : shown.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="file-text" size={26} color={T.mute} />
            <Text style={styles.emptyText}>
              {filter === 'draft'
                ? 'No drafts'
                : filter === 'trash'
                  ? 'Trash is empty. Trashed bills stay here and can be restored.'
                  : `No ${BRANDS[brand].label} ${KIND_TAB[kind].toLowerCase()} yet`}
            </Text>
          </View>
        ) : (
          <>
          {billPage.items.map((b, i) => {
            const t = billTotals(b);
            const tone = BILL_STATUS_TONE[b.status];
            const newDay = dayHeads && b.function_date && b.function_date !== billPage.items[i - 1]?.function_date;
            const n = b.function_date ? perDate.get(b.function_date) ?? 0 : 0;
            return (
              <Fragment key={b.id}>
              {newDay ? (
                <Text style={styles.dayHead}>
                  {dayLabel(b.function_date!)} · {n} {n === 1 ? 'event' : 'events'}
                </Text>
              ) : null}
              <Pressable
                onPress={() => router.push(`${base}/${b.id}` as any)}
                style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
                accessibilityRole="button"
                accessibilityLabel={`${b.number ?? 'Draft'} ${b.client_name ?? ''}`}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.number}>{b.number ?? 'Draft'}</Text>
                  <View style={styles.pills}>
                    {/* Still to print (079): a printed bill shows nothing here. */}
                    {printState(b) === 'not' || printState(b) === 'changed' ? (
                      <View style={[styles.status, styles.printPill]}>
                        <Text style={[styles.statusText, { color: T.amber }]}>
                          {printState(b) === 'changed' ? 'Changed · print again' : 'Not printed'}
                        </Text>
                      </View>
                    ) : null}
                    {/* Not when the filter already says it (e.g. "Pending" under Pending). */}
                    {(kind === 'client' || kind === 'package' || b.status === 'draft' || b.status === 'trash') && b.status !== filter ? (
                      <View style={[styles.status, { backgroundColor: tone.bg }]}>
                        <Text style={[styles.statusText, { color: tone.color }]}>{STATUS_LABEL[b.status]}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                <Text style={styles.client} numberOfLines={1}>{b.client_name || 'No name yet'}</Text>
                {b.event_type ? (
                  <Text style={styles.meta} numberOfLines={1}>{b.event_type}</Text>
                ) : null}
                <View style={styles.facts}>
                  <View style={styles.fact}>
                    <Feather name="calendar" size={13} color={b.function_date ? T.inkSoft : T.mute} />
                    <Text style={styles.factLabel}>Event date</Text>
                    <Text style={[styles.factText, !b.function_date && styles.factEmpty]} numberOfLines={1}>
                      {b.function_date ? format(parseISO(b.function_date), 'd MMM yyyy, EEE') : 'No date yet'}
                    </Text>
                  </View>
                  <View style={styles.fact}>
                    <Feather name="map-pin" size={13} color={b.venue ? T.inkSoft : T.mute} />
                    <Text style={styles.factLabel}>Venue</Text>
                    <Text style={[styles.factText, !b.venue && styles.factEmpty]} numberOfLines={1}>
                      {b.venue || 'No venue yet'}
                    </Text>
                  </View>
                </View>
                <View style={styles.money}>
                  <Text style={styles.moneyText}>Total {rupees(t.total)}</Text>
                  <Text style={[styles.moneyText, { color: t.balance > 0 ? T.coral : T.green }]}>
                    Balance {rupees(t.balance)}
                  </Text>
                </View>
              </Pressable>
              </Fragment>
            );
          })}
          <ShowMore page={billPage} />
          </>
        )}
      </ScrollView>

      {settingsOpen ? (
        <BillSettingsSheet brand={brand} onDismiss={() => setSettingsOpen(false)} onSaved={setSnack} />
      ) : null}
      <Snackbar visible={!!snack} onDismiss={() => setSnack('')} duration={3000} wrapperStyle={{ marginBottom: 90 }}>
        {snack}
      </Snackbar>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  back: { width: 32, height: 40, justifyContent: 'center', marginLeft: -8 },
  headerActions: { flexDirection: 'row', gap: 8 },
  brands: { flexDirection: 'row', gap: 8, marginHorizontal: 20, marginBottom: 12 },
  brandBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: T.soft2,
    backgroundColor: T.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  brandBtnSmall: { flex: 3, gap: 5, paddingHorizontal: 6 },
  brandBtnBig: { flex: 7 },
  brandDots: { flexDirection: 'row', gap: 3 },
  brandDot: { width: 8, height: 8, borderRadius: 4 },
  brandDotOnDark: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)' },
  brandText: { fontFamily: 'Inter_700Bold', fontSize: 14, color: T.inkSoft },
  brandTextActive: { color: T.white },
  totalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 20,
    marginBottom: 8,
    backgroundColor: T.card,
    borderRadius: 14,
    paddingVertical: 7,
    paddingHorizontal: 10,
    ...appSoftShadow,
  },
  totalIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: T.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  totalLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 11, color: T.mute },
  totalValue: { fontFamily: 'Inter_800ExtraBold', fontSize: 16, color: T.ink },
  totalCount: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: T.inkSoft },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: T.card,
    alignItems: 'center',
    justifyContent: 'center',
    ...appSoftShadow,
  },
  newBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: T.charcoal,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...appSoftShadow,
  },
  newText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.white },
  segment: {
    flexDirection: 'row',
    marginHorizontal: 20,
    backgroundColor: T.soft2,
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  segBtn: { flex: 1, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  segActive: { backgroundColor: T.card, ...appSoftShadow },
  segText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.inkSoft },
  // Room above and below inside the strip, or it clips the chips' shadow
  // (it falls lower than it rises, and is softer on web). A fixed height —
  // chip 34 + 8 above + 16 below — because on web the strip otherwise ignores
  // that room and the search box (pulled up by the extra) covered the chips.
  chipsWrap: { flexGrow: 0, flexShrink: 0, height: 58, marginTop: 4 },
  chips: { gap: 8, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, alignItems: 'flex-start' },
  chip: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: T.card,
    justifyContent: 'center',
    ...appSoftShadow,
  },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  chipCount: { fontFamily: 'Inter_500Medium', color: T.mute },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginTop: -4 },
  sortBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: T.card,
    alignItems: 'center',
    justifyContent: 'center',
    ...appSoftShadow,
  },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    borderRadius: 14,
    paddingHorizontal: 14,
    backgroundColor: T.card,
    ...appSoftShadow,
  },
  searchInput: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, color: T.ink },
  body: { padding: 20, paddingBottom: 130, gap: 10, maxWidth: 700, width: '100%', alignSelf: 'center' },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontFamily: 'Inter_500Medium', fontSize: 14, color: T.mute },
  card: { backgroundColor: T.card, borderRadius: 18, padding: 14, gap: 3, ...appSoftShadow },
  dayHead: { fontFamily: 'Inter_700Bold', fontSize: 12.5, color: T.inkSoft, marginTop: 6, marginBottom: -2, marginLeft: 4 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  number: { fontFamily: 'Inter_700Bold', fontSize: 12.5, color: T.mute, letterSpacing: 0.4 },
  status: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 9 },
  pills: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  printPill: { backgroundColor: '#FFF4DE' },
  statusText: { fontFamily: 'Inter_700Bold', fontSize: 11 },
  client: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink },
  meta: { fontFamily: 'Inter_400Regular', fontSize: 13, color: T.mute },
  facts: { gap: 4, marginTop: 6 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  // Same width for both, so the date and the venue start in line.
  factLabel: { width: 70, fontFamily: 'Inter_500Medium', fontSize: 12, color: T.mute },
  factText: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.ink },
  factEmpty: { fontFamily: 'Inter_400Regular', color: T.mute },
  money: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  moneyText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
});
