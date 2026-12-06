// ============================================================================
// VEBOSSO EMS — One production order
// Owner: fetch the bill, add what goes (from Production, or written out), pick
// who it is for, and share. Changing it afterwards still works; stock follows.
// The people it is shared with: see the bill's details and balance and every
// line with its photo, tick what has gone, write a note on a line, add
// anything extra (with a photo), and mark the whole order sent.
// Updates from the other side show up live.
// ============================================================================

import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Menu, Snackbar, Text } from 'react-native-paper';
import { AppTheme as T, screenChrome } from '../constants/theme';
import { rupees } from '../lib/accounts';
import { Alert } from '../lib/alert';
import { imageThumb } from '../lib/cloudinary';
import { fetchProductionItems } from '../lib/production';
import {
  addExtraLine,
  addStockLines,
  addTheirLine,
  billToOrderFields,
  deleteLine,
  deleteOrder,
  fetchOrder,
  fetchOrderPeople,
  ORDER_STATUS_LABEL,
  orderTitle,
  removeTheirLine,
  replyLine,
  setOrderBill,
  setOrderDone,
  setOrderPeople,
  shareOrder,
  tickLine,
  updateLine,
  type BillForOrder,
  type OrderDetail,
} from '../lib/productionOrders';
import { qtyText } from '../lib/production';
import { supabase } from '../lib/supabase';
import { telUrl } from '../lib/venues';
import { useAuthStore } from '../store/authStore';
import { ProductionOrderLine } from '../types/database';
import { ImageViewerModal } from './ImageViewerModal';
import { OwnerLineSheet, ReplySheet, TheirLineSheet } from './OrderLineSheets';
import { shareOrderOnWhatsApp } from '../lib/orderPdf';
import { BillPickerSheet, PeoplePickerSheet, ProductionPickerSheet } from './OrderPickers';

type Sheet =
  | { kind: 'bill' }
  | { kind: 'pick' }
  | { kind: 'people' }
  | { kind: 'extra' }
  | { kind: 'line'; line: ProductionOrderLine }
  | { kind: 'reply'; line: ProductionOrderLine }
  | { kind: 'theirs' };

export function OrderScreen({ backTo }: { backTo: string }) {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useAuthStore((s) => s.profile);
  const isOwner = me?.role === 'owner';

  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [snack, setSnack] = useState('');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  // The owner made the order, so the bill's details start folded (balance and
  // one line stay). The team needs them, so for them they start open.
  const [billOpen, setBillOpen] = useState(!isOwner);
  const [viewing, setViewing] = useState<{ uri: string; title: string } | null>(null);
  // Owner: names of the people (for "Assigned to") and Production's stock now.
  const [names, setNames] = useState<Record<string, string>>({});
  const [stockNow, setStockNow] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    if (!id) return;
    const res = await fetchOrder(id);
    if (res.success) {
      setDetail(res.data);
      setError('');
    } else {
      setError(res.error);
    }
    setIsLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isOwner) return;
    void fetchOrderPeople().then((res) => {
      if (res.success) setNames(Object.fromEntries(res.data.map((p) => [p.id, p.full_name])));
    });
    void fetchProductionItems().then((res) => {
      if (res.success) setStockNow(Object.fromEntries(res.data.map((it) => [it.id, it.stock])));
    });
  }, [isOwner]);

  // Ticks, notes and additions from the other side, as they happen.
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 400);
    };
    const channel = supabase
      .channel(`order_${id}_${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'production_order_lines', filter: `order_id=eq.${id}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'production_orders', filter: `id=eq.${id}` }, soon)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [id, load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // "Order" makes a draft straight away; one left with nothing in it (no bill,
  // no lines, nobody) is thrown away on leaving, so the list doesn't fill up.
  const latest = useRef<OrderDetail | null>(null);
  latest.current = detail;
  useEffect(
    () => () => {
      const d = latest.current;
      if (isOwner && d && d.order.status === 'draft' && !d.order.bill_id && !d.lines.length && !d.people.length) {
        void deleteOrder(d.order.id);
      }
    },
    [isOwner],
  );

  const order = detail?.order ?? null;
  const lines = detail?.lines ?? [];
  const people = detail?.people ?? [];
  const ours = useMemo(() => lines.filter((l) => l.source !== 'added'), [lines]);
  const theirs = useMemo(() => lines.filter((l) => l.source === 'added'), [lines]);
  const isDraft = order?.status === 'draft';

  const goBack = () => (router.canGoBack() ? router.back() : router.replace(backTo as any));

  const putLine = (line: ProductionOrderLine) =>
    setDetail((d) => (d ? { ...d, lines: d.lines.some((l) => l.id === line.id) ? d.lines.map((l) => (l.id === line.id ? line : l)) : [...d.lines, line] } : d));
  const dropLine = (lineId: string) => setDetail((d) => (d ? { ...d, lines: d.lines.filter((l) => l.id !== lineId) } : d));

  // ---- Owner actions ---------------------------------------------------------

  // The card fills in at once; the save goes on behind it (undone if it fails).
  const pickBill = async (bill: BillForOrder) => {
    if (!order) return;
    const before = order;
    setSheet(null);
    setDetail((d) => (d ? { ...d, order: { ...d.order, ...billToOrderFields(bill) } } : d));
    const res = await setOrderBill(order.id, bill);
    if (res.success) setDetail((d) => (d ? { ...d, order: res.data } : d));
    else {
      setDetail((d) => (d ? { ...d, order: before } : d));
      setSnack(res.error);
    }
  };

  const share = () => {
    if (!order) return;
    if (!ours.length) return setSnack('Add items first');
    if (!people.length) return setSnack('Assign someone first');
    const who = people.map((p) => names[p] ?? 'someone').join(', ');
    Alert.alert('Assign this order?', `${who} will see it. Stock is reduced now.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Assign',
        onPress: async () => {
          setBusy(true);
          const res = await shareOrder(order, people);
          setBusy(false);
          if (!res.success) return setSnack(res.error);
          setDetail((d) => (d ? { ...d, order: res.data } : d));
          setSnack('Assigned');
        },
      },
    ]);
  };

  const confirmDelete = () => {
    if (!order) return;
    Alert.alert(
      'Delete this order?',
      `${isDraft ? '' : 'Its items go back into stock. '}You can bring it back from the Recycle bin.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteOrder(order.id);
            if (!res.success) return setSnack(res.error);
            goBack();
          },
        },
      ],
    );
  };

  // ---- Either side -------------------------------------------------------------

  const tick = async (line: ProductionOrderLine) => {
    putLine({ ...line, checked: !line.checked });
    const res = await tickLine(line.id, !line.checked);
    if (res.success) putLine(res.data);
    else {
      putLine(line);
      setSnack(res.error);
    }
  };

  const markDone = (done: boolean) => {
    if (!order) return;
    const go = async () => {
      setBusy(true);
      const res = await setOrderDone(order, done, isOwner);
      setBusy(false);
      if (!res.success) return setSnack(res.error);
      setDetail((d) => (d ? { ...d, order: res.data } : d));
    };
    if (!done) return void go();
    const left = ours.filter((l) => !l.checked).length;
    Alert.alert('Mark as dispatched?', left ? `${left} not marked OK yet.` : 'Everything is marked OK.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Dispatched', onPress: () => void go() },
    ]);
  };

  const removeTheirs = (line: ProductionOrderLine) =>
    Alert.alert(`Remove ${line.name}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const res = await removeTheirLine(line.id);
          if (!res.success) return setSnack(res.error);
          dropLine(line.id);
        },
      },
    ]);

  // ---- Render ----------------------------------------------------------------------

  if (isLoading || !order) {
    return (
      <View style={screenChrome.root}>
        <Header title={isLoading ? '' : 'Order'} subtitle={isLoading ? 'Loading…' : ''} onBack={goBack} />
        {error ? <Text style={[styles.error, { marginHorizontal: 20 }]}>{error}</Text> : null}
        {isLoading ? <ActivityIndicator color={T.charcoal} style={{ marginTop: 40 }} /> : null}
      </View>
    );
  }

  const hasBill = !!(order.bill_id || order.client_name || order.bill_number);
  const statusLine =
    order.status === 'done'
      ? `Dispatched${order.done_by_name ? ` · by ${order.done_by_name}` : ''}${order.done_at ? ` · ${format(new Date(order.done_at), 'd MMM, h:mm a')}` : ''}`
      : order.status === 'shared'
        ? `Assigned${order.shared_at ? ` · ${format(new Date(order.shared_at), 'd MMM, h:mm a')}` : ''}`
        : 'Draft · not assigned yet';

  return (
    <View style={screenChrome.root}>
      <Header
        title={orderTitle(order)}
        subtitle={ORDER_STATUS_LABEL[order.status] + (order.function_date ? ` · ${format(parseISO(order.function_date), 'd MMM yyyy')}` : '')}
        onBack={goBack}
        right={
          isOwner ? (
            <View style={styles.headActions}>
            {/* WhatsApp: the order's PDF, straight into WhatsApp — pick the chat there. */}
            <Pressable
              onPress={async () => {
                setSharing(true);
                try {
                  await shareOrderOnWhatsApp(order, lines);
                } catch (e: any) {
                  setSnack(e?.message || 'Could not share the order');
                } finally {
                  setSharing(false);
                }
              }}
              disabled={sharing}
              style={screenChrome.iconButton}
              accessibilityRole="button"
              accessibilityLabel="Share on WhatsApp"
            >
              {sharing ? <ActivityIndicator size="small" color={T.ink} /> : <MaterialCommunityIcons name="whatsapp" size={21} color="#1FA855" />}
            </Pressable>
            <Menu
              visible={menuOpen}
              onDismiss={() => setMenuOpen(false)}
              anchor={
                <Pressable onPress={() => setMenuOpen(true)} style={screenChrome.iconButton} accessibilityLabel="More">
                  <Feather name="more-vertical" size={18} color={T.ink} />
                </Pressable>
              }
              contentStyle={styles.menu}
            >
              <Menu.Item
                leadingIcon="trash-can-outline"
                title="Delete order"
                titleStyle={{ color: T.coral }}
                onPress={() => {
                  setMenuOpen(false);
                  confirmDelete();
                }}
              />
            </Menu>
            </View>
          ) : null
        }
      />

      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {/* The bill: its details and what is still to collect. */}
        {hasBill ? (
          <View style={styles.card}>
            {order.balance != null ? (
              <View style={styles.balance}>
                <Text style={styles.balanceLabel}>Balance to collect</Text>
                <Text style={styles.balanceValue}>{rupees(order.balance)}</Text>
              </View>
            ) : null}
            <Pressable
              onPress={() => setBillOpen((o) => !o)}
              style={styles.billHead}
              accessibilityRole="button"
              accessibilityState={{ expanded: billOpen }}
              accessibilityLabel="Bill details"
            >
              <Text style={styles.billSummary} numberOfLines={billOpen ? undefined : 1}>
                {[order.bill_number, order.timing, order.venue].filter(Boolean).join(' · ') || 'Bill details'}
              </Text>
              <Text style={styles.linkText}>{billOpen ? 'Hide' : 'Details'}</Text>
              <Feather name={billOpen ? 'chevron-up' : 'chevron-down'} size={16} color={T.blue} />
            </Pressable>
            {billOpen ? (
              <>
                <Fact label="Client" value={order.client_name} />
                <Fact
                  label="Function"
                  value={[order.function_date ? format(parseISO(order.function_date), 'EEE, d MMM yyyy') : null, order.timing].filter(Boolean).join(' · ')}
                />
                <Fact label="Venue" value={[order.venue, order.hall_floor].filter(Boolean).join(' · ')} />
                <Fact label="Event" value={order.event_type} />
                <Fact label="Guests" value={order.guests} />
                <Fact label="Phone" value={order.phone} onPress={order.phone ? () => void Linking.openURL(telUrl(order.phone!)) : undefined} />
                <Fact label="Other phone" value={order.alt_phone} onPress={order.alt_phone ? () => void Linking.openURL(telUrl(order.alt_phone!)) : undefined} />
                <Fact label="Address" value={order.address} />
                {order.bill_items.length ? (
                  <View style={styles.fact}>
                    <Text style={styles.factLabel}>On the bill</Text>
                    {order.bill_items.map((t, i) => (
                      <Text key={i} style={styles.billItem}>
                        • {t}
                      </Text>
                    ))}
                  </View>
                ) : null}
                {isOwner ? (
                  <Pressable onPress={() => setSheet({ kind: 'bill' })} style={styles.link} hitSlop={6}>
                    <Text style={styles.linkText}>Change bill</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </View>
        ) : isOwner ? (
          <Pressable style={styles.dashed} onPress={() => setSheet({ kind: 'bill' })} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={T.inkSoft} /> : <Feather name="file-text" size={16} color={T.ink} />}
            <Text style={styles.dashedText}>Link bill</Text>
          </Pressable>
        ) : null}

        {/* What goes. */}
        <Section title="Items" count={ours.length ? `${ours.filter((l) => l.checked).length} of ${ours.length} OK` : undefined}>
          {ours.map((l) => (
            <LineRow
              key={l.id}
              line={l}
              canTick={!isDraft && !isOwner}
              showTick={!isDraft && isOwner}
              onTick={() => void tick(l)}
              onPhoto={l.photo ? () => setViewing({ uri: l.photo!.url, title: l.name }) : undefined}
              onPress={isOwner ? () => setSheet({ kind: 'line', line: l }) : undefined}
              onNote={isOwner ? undefined : () => setSheet({ kind: 'reply', line: l })}
            />
          ))}
          {!ours.length ? <Text style={styles.empty}>{isOwner ? 'No items yet.' : 'No items on this order.'}</Text> : null}
          {isOwner ? (
            <View style={[styles.addRow, styles.addRowSplit]}>
              <AddButton icon="edit-3" label="Add other item" onPress={() => setSheet({ kind: 'extra' })} />
              <AddButton icon="package" label="Add from stock" onPress={() => setSheet({ kind: 'pick' })} />
            </View>
          ) : null}
        </Section>

        {/* Added from the other side. */}
        {theirs.length || (!isOwner && !isDraft) ? (
          <Section title="Added by team">
            {theirs.map((l) => (
              <LineRow
                key={l.id}
                line={l}
                canTick={false}
                onPhoto={l.photo ? () => setViewing({ uri: l.photo!.url, title: l.name }) : undefined}
                onRemove={isOwner || l.added_by === me?.id ? () => removeTheirs(l) : undefined}
              />
            ))}
            {!isOwner ? (
              <View style={styles.addRow}>
                <AddButton icon="plus" label="Add item" onPress={() => setSheet({ kind: 'theirs' })} />
              </View>
            ) : null}
          </Section>
        ) : null}

        {/* Owner: who it is for. */}
        {isOwner ? (
          <Section title="Assigned to">
            <Pressable onPress={() => setSheet({ kind: 'people' })} style={styles.peopleRow} accessibilityRole="button">
              <Feather name="users" size={16} color={T.inkSoft} />
              <Text style={[styles.peopleText, !people.length && { color: T.mute }]} numberOfLines={2}>
                {people.length ? people.map((p) => names[p] ?? '…').join(', ') : 'Choose people'}
              </Text>
              <Feather name="chevron-right" size={16} color={T.mute} />
            </Pressable>
          </Section>
        ) : null}

        <Text style={styles.status}>{statusLine}</Text>

        {isOwner && isDraft ? (
          <Pressable style={[styles.primary, busy && { opacity: 0.6 }]} onPress={share} disabled={busy}>
            {busy ? <ActivityIndicator color={T.white} /> : <Text style={styles.primaryText}>Assign order</Text>}
          </Pressable>
        ) : null}
        {!isOwner && order.status === 'shared' ? (
          <Pressable style={[styles.primary, busy && { opacity: 0.6 }]} onPress={() => markDone(true)} disabled={busy}>
            {busy ? <ActivityIndicator color={T.white} /> : <Text style={styles.primaryText}>Mark dispatched</Text>}
          </Pressable>
        ) : null}
        {!isOwner && order.status === 'done' ? (
          <Pressable style={styles.secondary} onPress={() => markDone(false)} disabled={busy}>
            <Text style={styles.secondaryText}>Undo dispatched</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      {/* Sheets ---------------------------------------------------------------- */}
      {sheet?.kind === 'bill' ? <BillPickerSheet onDismiss={() => setSheet(null)} onPick={(b) => void pickBill(b)} /> : null}

      {sheet?.kind === 'pick' ? (
        <ProductionPickerSheet
          busy={busy}
          onDismiss={() => setSheet(null)}
          onAdd={async (picks) => {
            setBusy(true);
            const res = await addStockLines(order.id, picks);
            setBusy(false);
            if (!res.success) return setSnack(res.error);
            res.data.forEach(putLine);
            if (!isDraft) {
              setStockNow((s) => {
                const next = { ...s };
                for (const p of picks) next[p.item.id] = Math.max(0, (next[p.item.id] ?? p.item.stock) - p.qty);
                return next;
              });
            }
            setSheet(null);
          }}
        />
      ) : null}

      {sheet?.kind === 'people' ? (
        <PeoplePickerSheet
          busy={busy}
          selected={people}
          onDismiss={() => setSheet(null)}
          onSave={async (ids) => {
            setBusy(true);
            const res = await setOrderPeople(order, people, ids);
            setBusy(false);
            if (!res.success) return setSnack(res.error);
            setDetail((d) => (d ? { ...d, people: ids } : d));
            setSheet(null);
          }}
        />
      ) : null}

      {sheet?.kind === 'extra' ? (
        <OwnerLineSheet
          line={null}
          onDismiss={() => setSheet(null)}
          onSave={async (f) => {
            const res = await addExtraLine(order.id, f.name, f.qty, f.note, f.photo);
            if (!res.success) return res.error;
            putLine(res.data);
            return null;
          }}
        />
      ) : null}

      {sheet?.kind === 'line' ? (
        <OwnerLineSheet
          line={sheet.line}
          stock={sheet.line.item_id && stockNow[sheet.line.item_id] != null ? qtyText(stockNow[sheet.line.item_id], sheet.line.unit) : null}
          onDismiss={() => setSheet(null)}
          onSave={async (f) => {
            const l = sheet.line;
            const res = await updateLine(
              l.id,
              l.source === 'stock' ? { qty: f.qty, note: f.note } : { name: f.name, qty: f.qty, note: f.note, photo: f.photo },
            );
            if (!res.success) return res.error;
            putLine(res.data);
            if (!isDraft && l.item_id && l.qty != null && f.qty != null) {
              setStockNow((s) => ({ ...s, [l.item_id!]: Math.max(0, (s[l.item_id!] ?? 0) - (f.qty! - l.qty!)) }));
            }
            return null;
          }}
          onRemove={() => {
            const l = sheet.line;
            Alert.alert(`Remove ${l.name}?`, !isDraft && l.source === 'stock' ? 'Its quantity goes back into stock.' : undefined, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Remove',
                style: 'destructive',
                onPress: async () => {
                  const res = await deleteLine(l.id);
                  if (!res.success) return setSnack(res.error);
                  dropLine(l.id);
                  setSheet(null);
                },
              },
            ]);
          }}
        />
      ) : null}

      {sheet?.kind === 'reply' ? (
        <ReplySheet
          line={sheet.line}
          onDismiss={() => setSheet(null)}
          onSave={async (text) => {
            const res = await replyLine(sheet.line.id, text);
            if (!res.success) return res.error;
            putLine(res.data);
            return null;
          }}
        />
      ) : null}


      {sheet?.kind === 'theirs' ? (
        <TheirLineSheet
          onDismiss={() => setSheet(null)}
          onSave={async (f) => {
            const res = await addTheirLine(order.id, f);
            if (!res.success) return res.error;
            putLine(res.data);
            return null;
          }}
        />
      ) : null}

      <ImageViewerModal uri={viewing?.uri ?? null} title={viewing?.title} onDismiss={() => setViewing(null)} />

      <Snackbar visible={!!snack} onDismiss={() => setSnack('')} duration={3000} wrapperStyle={{ marginBottom: 90 }}>
        {snack}
      </Snackbar>
    </View>
  );
}

// ---------------------------------------------------------------------------

function Header({ title, subtitle, onBack, right }: { title: string; subtitle: string; onBack: () => void; right?: ReactNode }) {
  return (
    <View style={screenChrome.headerRow}>
      <View style={styles.titleRow}>
        <Pressable onPress={onBack} style={styles.back} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
          <Feather name="chevron-left" size={22} color={T.ink} />
        </Pressable>
        <View style={{ flexShrink: 1 }}>
          <Text style={screenChrome.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={screenChrome.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>
      {right}
    </View>
  );
}

function Fact({ label, value, onPress }: { label: string; value: string | null | undefined; onPress?: () => void }) {
  if (!value?.trim()) return null;
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={[styles.factValue, onPress && { color: T.blue }]} onPress={onPress} selectable>
        {value}
      </Text>
    </View>
  );
}

function Section({ title, count, children }: { title: string; count?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {count ? <Text style={styles.sectionCount}>{count}</Text> : null}
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function AddButton({ icon, label, onPress }: { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.addBtn, pressed && { backgroundColor: T.soft2 }]} onPress={onPress} accessibilityRole="button">
      <Feather name={icon} size={14} color={T.ink} />
      <Text style={styles.addBtnText}>{label}</Text>
    </Pressable>
  );
}

function LineRow({
  line,
  canTick,
  showTick,
  onTick,
  onPhoto,
  onPress,
  onNote,
  onRemove,
}: {
  line: ProductionOrderLine;
  canTick: boolean;
  /** The owner: the tick shows, but only the team can change it. */
  showTick?: boolean;
  onTick?: () => void;
  onPhoto?: () => void;
  onPress?: () => void;
  /** The team: write or change their note on this line. */
  onNote?: () => void;
  onRemove?: () => void;
}) {
  // The team runs down the list fast: the whole row marks it OK (tap again to
  // undo); the note has its own small button so it isn't hit by mistake.
  return (
    <Pressable
      style={({ pressed }) => [styles.line, pressed && canTick && styles.linePressed]}
      onPress={canTick ? onTick : undefined}
      disabled={!canTick}
      accessibilityRole={canTick ? 'checkbox' : undefined}
      accessibilityState={canTick ? { checked: line.checked } : undefined}
      accessibilityLabel={canTick ? `${line.name}, ${line.checked ? 'OK' : 'not OK yet'}` : undefined}
    >
      {showTick ? (
        <View style={styles.tick} accessibilityLabel={line.checked ? `${line.name} marked OK` : `${line.name} not marked OK yet`}>
          <Feather name={line.checked ? 'check-circle' : 'circle'} size={22} color={line.checked ? T.green : T.soft2} />
        </View>
      ) : null}
      {line.photo ? (
        <Pressable onPress={onPhoto} accessibilityRole="imagebutton" accessibilityLabel={`Photo of ${line.name}`}>
          <Image source={{ uri: imageThumb(line.photo, 160) }} style={styles.thumb} contentFit="cover" />
        </Pressable>
      ) : null}
      <Pressable style={{ flex: 1, minWidth: 0 }} onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}>
        <Text style={[styles.lineName, line.checked && styles.lineDone]}>
          {line.name}
          {line.qty != null ? <Text style={styles.lineQty}>{`  × ${line.source === 'stock' ? qtyText(line.qty, line.unit) : line.qty}`}</Text> : null}
        </Text>
        {line.note ? <Text style={styles.lineNote}>{line.note}</Text> : null}
        {line.source === 'added' && line.added_by_name ? <Text style={styles.lineMeta}>Added by {line.added_by_name}</Text> : null}
        {line.reply ? (
          <Text style={styles.reply}>
            {line.source === 'added' ? '' : 'Note: '}
            {line.reply}
          </Text>
        ) : null}
        {line.checked && line.checked_by_name ? <Text style={styles.lineMeta}>Marked OK by {line.checked_by_name}</Text> : null}
      </Pressable>
      {onNote ? (
        <Pressable
          onPress={onNote}
          hitSlop={6}
          style={[styles.noteBtn, line.reply && styles.noteBtnOn]}
          accessibilityRole="button"
          accessibilityLabel={line.reply ? `Edit note on ${line.name}` : `Add note on ${line.name}`}
        >
          <Feather name="message-square" size={17} color={line.reply ? T.blue : T.inkSoft} />
        </Pressable>
      ) : null}
      {canTick ? (
        <View style={styles.okMark}>
          <Feather name={line.checked ? 'check-circle' : 'circle'} size={28} color={line.checked ? T.green : T.soft2} />
        </View>
      ) : null}
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8} style={styles.remove} accessibilityLabel={`Remove ${line.name}`}>
          <Feather name="x" size={16} color={T.mute} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  back: { width: 32, height: 40, justifyContent: 'center', marginLeft: -8 },
  menu: { backgroundColor: T.card, borderRadius: 14 },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  body: { paddingHorizontal: 20, paddingBottom: 140 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 10 },
  card: { ...screenChrome.card, borderRadius: 18, padding: 14 },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: T.soft,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  balanceLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  balanceValue: { fontFamily: 'Inter_700Bold', fontSize: 17, color: T.ink },
  fact: { paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.hairline },
  factLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 11.5, color: T.mute, marginBottom: 2 },
  factValue: { fontFamily: 'Inter_500Medium', fontSize: 14.5, color: T.ink },
  billHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  billSummary: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 13.5, color: T.inkSoft },
  billItem: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.inkSoft, lineHeight: 20 },
  link: { alignSelf: 'flex-start', marginTop: 10 },
  linkText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.blue },
  dashed: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: T.soft2,
  },
  dashedText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  section: { marginTop: 18 },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 },
  sectionTitle: { fontFamily: 'Inter_700Bold', fontSize: 12, color: T.mute, textTransform: 'uppercase', letterSpacing: 0.5 },
  sectionCount: { fontFamily: 'Inter_500Medium', fontSize: 12.5, color: T.mute },
  empty: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  addRowSplit: { justifyContent: 'space-between' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: T.soft,
  },
  addBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  line: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: T.hairline,
  },
  tick: { paddingTop: 2 },
  thumb: { width: 52, height: 52, borderRadius: 10, backgroundColor: T.soft },
  lineName: { fontFamily: 'Inter_600SemiBold', fontSize: 14.5, color: T.ink },
  lineDone: { color: T.inkSoft },
  lineQty: { fontFamily: 'Inter_700Bold', color: T.ink },
  lineNote: { fontFamily: 'Inter_400Regular', fontSize: 13, color: T.inkSoft, marginTop: 2 },
  lineMeta: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute, marginTop: 2 },
  reply: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
    color: T.ink,
    backgroundColor: T.soft,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginTop: 5,
    overflow: 'hidden',
  },
  linePressed: { backgroundColor: T.soft },
  noteBtn: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  noteBtnOn: { backgroundColor: T.blueSoft },
  okMark: { alignSelf: 'center', paddingLeft: 2 },
  remove: { paddingTop: 2 },
  peopleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  peopleText: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 14.5, color: T.ink },
  status: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, textAlign: 'center', marginTop: 18 },
  primary: {
    height: 50,
    borderRadius: 999,
    backgroundColor: T.charcoal,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  primaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
  secondary: { height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  secondaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.inkSoft },
});
