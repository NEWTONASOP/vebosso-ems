// ============================================================================
// VEBOSSO EMS — Navgrah Leads (owner tab; others open it from home when given
// access). Leads grouped banquet by banquet (collapsible), soonest function
// first. Add one by one, or import / export Excel (dof, name, function,
// contact, remarks). Tap a number to call; save a lead — or a whole banquet —
// to the phone's contacts as "<name> <banquet> <dof> <function>".
// One shared list (migration 042). Inside a banquet, leads are split by their
// remark ("Not picked", "Interested"…, 078); leads without one follow as usual.
// ============================================================================

import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Menu, Snackbar, Text } from 'react-native-paper';
import { AppTheme as T, screenChrome } from '../constants/theme';
import { useMyAccess } from '../lib/accessRules';
import { Alert } from '../lib/alert';
import { addBanquet, contactName, deleteBanquet, deleteLeads, fetchBanquets, fetchLabels, fetchLeads, leadPhones, markLeadsTouched } from '../lib/leads';
// Loaded on first use: the spreadsheet code is big and slowed down app start.
const leadsFile = () => import('../lib/leadsFile');
import { supabase } from '../lib/supabase';
import { telUrl, whatsappUrl } from '../lib/venues';
import { clipTime } from '../lib/voice';
import { Lead, LeadBanquet, LeadLabel } from '../types/database';
import { labelColor } from './LeadLabelPicker';
import { Chevron, DropdownBody } from './Dropdown';
import { LeadSheet } from './LeadSheet';
import { LeadsImportSheet } from './LeadsImportSheet';
import { MoveLeadsSheet } from './MoveLeadsSheet';
import { NavgrahLogo } from './NavgrahLogo';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SmoothTextInput as TextInput } from './SmoothTextInput';
import { useKeyboardOverlap } from '../lib/useKeyboardHeight';

const WHATSAPP_GREEN = '#1FA855';
/** Leads drawn per banquet at first; "Show more" adds this many again. */
const PAGE = 30;

const loadAll = async () => {
  const [leads, banquets, labels] = await Promise.all([fetchLeads(), fetchBanquets(), fetchLabels()]);
  return { leads, banquets, labels };
};

type Group = { id: string; name: string; banquet: LeadBanquet | null; leads: Lead[] };

export function LeadsScreen({ showBack }: { showBack?: boolean }) {
  // Shrink to the space above the keyboard so the focused box stays in sight.
  const { ref: keyboardRef, overlap: keyboardInset } = useKeyboardOverlap();
  const router = useRouter();
  // What this person's access rules allow (062): hides buttons they can't use.
  const access = useMyAccess('leads');
  const [leads, setLeads] = useState<Lead[]>([]);
  const [banquets, setBanquets] = useState<LeadBanquet[]>([]);
  // The shared remarks (078), in the order they were made.
  const [labels, setLabels] = useState<LeadLabel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  // How many leads each open banquet shows (PAGE to start).
  const [shown, setShown] = useState<Record<string, number>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [snack, setSnack] = useState('');
  // The lead popup: a lead to view, or 'new' (optionally in a banquet).
  const [sheet, setSheet] = useState<{ lead: Lead | null; banquetId: string | null } | null>(null);
  // Import: from the top (null target) or into one banquet.
  const [importing, setImporting] = useState<{ target: LeadBanquet | null } | null>(null);
  // Move every lead in a group to a banquet (⋮ → Move all).
  const [moving, setMoving] = useState<Group | null>(null);
  const [newBanquet, setNewBanquet] = useState<string | null>(null);
  const [addingBanquet, setAddingBanquet] = useState(false);
  // The add-banquet box is at the end of the list: scroll it into view above the keyboard.
  const scrollRef = useRef<ScrollView>(null);
  const addingBanquetRow = newBanquet !== null;
  useEffect(() => {
    if (!addingBanquetRow) return;
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    return () => clearTimeout(t);
  }, [addingBanquetRow, keyboardInset]);
  // The tab stays alive in the background: start at the top each time it's
  // opened, and don't leave a half-typed banquet box behind.
  useFocusEffect(
    useCallback(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return () => setNewBanquet(null);
    }, []),
  );

  const apply = useCallback((res: Awaited<ReturnType<typeof loadAll>>) => {
    if (res.leads.success) {
      setLeads(res.leads.data);
      setError('');
    } else {
      setError(res.leads.error);
    }
    if (res.banquets.success) setBanquets(res.banquets.data);
    setLabels(res.labels);
    setIsLoading(false);
  }, []);

  const load = useCallback(async () => apply(await loadAll()), [apply]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadAll().then((res) => active && apply(res));
      return () => {
        active = false;
      };
    }, [apply])
  );

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 400);
    };
    const channel = supabase
      .channel(`leads_${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lead_banquets' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lead_labels' }, soon)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const banquetName = (id: string | null) => banquets.find((b) => b.id === id)?.name ?? null;

  // A new search starts every banquet at one page again.
  useEffect(() => setShown({}), [query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((l) =>
      [l.name, l.function, l.contact, l.remarks, l.created_by_name, banquetName(l.banquet_id), l.dof ? format(parseISO(l.dof), 'd MMM yyyy') : '']
        .some((f) => f?.toLowerCase().includes(q))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, query, banquets]);

  // Banquet by banquet in name order; leads without a banquet last. While
  // searching, only banquets with matches show, opened.
  const groups = useMemo<Group[]>(() => {
    const known = new Set(banquets.map((b) => b.id));
    const list: Group[] = banquets.map((b) => ({ id: b.id, name: b.name, banquet: b, leads: filtered.filter((l) => l.banquet_id === b.id) }));
    const none = filtered.filter((l) => !l.banquet_id || !known.has(l.banquet_id));
    if (none.length) list.push({ id: 'none', name: 'No banquet', banquet: null, leads: none });
    return query.trim() ? list.filter((g) => g.leads.length > 0) : list;
  }, [banquets, filtered, query]);

  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const saveBanquet = async () => {
    if (newBanquet === null) return;
    setAddingBanquet(true);
    const res = await addBanquet(newBanquet);
    setAddingBanquet(false);
    if (!res.success) return setSnack(res.error);
    setBanquets((list) => [...list, res.data].sort((a, b) => a.name.localeCompare(b.name)));
    setOpenIds((prev) => new Set(prev).add(res.data.id));
    setNewBanquet(null);
    setSnack(`${res.data.name} added`);
  };

  const removeBanquet = (g: Group) => {
    if (!g.banquet) return;
    Alert.alert(
      `Remove ${g.name}?`,
      g.leads.length
        ? `Its ${g.leads.length} ${g.leads.length === 1 ? 'lead moves' : 'leads move'} to "No banquet". No lead is deleted.`
        : 'This banquet has no leads.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove banquet',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteBanquet(g.banquet!.id);
            setSnack(res.success ? `${g.name} removed` : res.error);
            if (res.success) await load();
          },
        },
      ]
    );
  };

  /** Every lead in the group that this person may delete (their rules decide). */
  const deletableIn = (g: Group) => g.leads.filter((l) => access.can('delete', { owner: l.created_by, target: l.banquet_id }));

  const removeAllLeads = (g: Group) => {
    const list = deletableIn(g);
    if (!list.length) return;
    const searching = !!query.trim();
    Alert.alert(
      `Delete ${list.length} ${list.length === 1 ? 'lead' : 'leads'}?`,
      `${searching ? 'The leads matching your search' : 'Every lead'} in ${g.name}${
        list.length < g.leads.length ? ` that you're allowed to delete` : ''
      }. They go to the Recycle bin and can be brought back from there.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete all',
          style: 'destructive',
          onPress: async () => {
            const res = await deleteLeads(list.map((l) => l.id));
            setSnack(res.success ? `${res.data} ${res.data === 1 ? 'lead' : 'leads'} deleted` : res.error);
            await load();
          },
        },
      ]
    );
  };

  /** Called, WhatsApped or saved: no longer new (050). */
  const touch = useCallback((ids: string[]) => {
    const now = new Date().toISOString();
    const set = new Set(ids);
    setLeads((list) => list.map((l) => (set.has(l.id) && !l.touched_at ? { ...l, touched_at: now } : l)));
    void markLeadsTouched(ids);
  }, []);

  const saveAllToPhone = async (g: Group) => {
    touch(g.leads.filter((l) => l.contact).map((l) => l.id));
    try {
      const n = await (await leadsFile()).saveLeadsToPhone(
        g.leads.map((lead) => ({ lead, banquetName: banquetName(lead.banquet_id) })),
        `${g.name} leads`
      );
      setSnack(`${n} ${n === 1 ? 'contact' : 'contacts'} sent to Contacts`);
    } catch (e: any) {
      setSnack(e?.message || 'Could not open Contacts');
    }
  };

  const doExport = async (list: Group[], base: string) => {
    const withLeads = list.filter((g) => g.leads.length);
    if (!withLeads.length) return setSnack('No leads to export');
    try {
      await (await leadsFile()).exportLeads(withLeads.map((g) => ({ name: g.name, leads: g.leads })), base);
    } catch (e: any) {
      setSnack(e?.message || 'Could not export');
    }
  };

  const saveOne = useCallback(
    async (lead: Lead) => {
      const bq = banquets.find((b) => b.id === lead.banquet_id)?.name ?? null;
      touch([lead.id]);
      try {
        await (await leadsFile()).saveLeadsToPhone([{ lead, banquetName: bq }], contactName(lead, bq));
      } catch (e: any) {
        setSnack(e?.message || 'Could not open Contacts');
      }
    },
    [banquets, touch]
  );
  const openLead = useCallback((lead: Lead) => setSheet({ lead, banquetId: lead.banquet_id }), []);
  const openWhatsApp = useCallback(
    (lead: Lead, phone: string) => {
      touch([lead.id]);
      void Linking.openURL(whatsappUrl(phone)).catch(() => setSnack('Could not open WhatsApp'));
    },
    [touch]
  );
  const call = useCallback(
    (lead: Lead, phone: string) => {
      touch([lead.id]);
      void Linking.openURL(telUrl(phone)).catch(() => setSnack('Could not open the phone app'));
    },
    [touch]
  );

  /** One run of leads: upcoming first, past ones behind "Show past leads", a page at a time. */
  const leadList = (key: string, list: Lead[], afterHeading: boolean) => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const upcoming = list.filter((l) => !l.dof || l.dof >= today);
    // Most recent function first.
    const past = list.filter((l) => l.dof && l.dof < today).sort((a, b) => (a.dof! < b.dof! ? 1 : -1));
    const pastKey = `${key}:past`;
    const pastOpen = !!query.trim() || openIds.has(pastKey);
    const upLimit = shown[key] ?? PAGE;
    const pastLimit = shown[pastKey] ?? PAGE;
    const rowFor = (l: Lead, divided: boolean) => (
      <LeadRow key={l.id} lead={l} divided={divided} onOpen={openLead} onSave={saveOne} onWhatsApp={openWhatsApp} onCall={call} />
    );
    const moreBtn = (k: string, total: number, limit: number) =>
      total > limit ? (
        <Pressable
          style={({ pressed }) => [styles.more, pressed && { backgroundColor: T.soft }]}
          onPress={() => setShown((m) => ({ ...m, [k]: (m[k] ?? PAGE) + PAGE * 2 }))}
          accessibilityRole="button"
        >
          <Text style={styles.moreText}>Show more · {total - limit} left</Text>
        </Pressable>
      ) : null;
    return (
      <>
        {past.length > 0 ? (
          <>
            <Pressable
              style={({ pressed }) => [styles.more, pressed && { backgroundColor: T.soft }]}
              onPress={() => toggle(pastKey)}
              accessibilityRole="button"
              accessibilityState={{ expanded: pastOpen }}
            >
              <Text style={styles.moreText}>
                {pastOpen ? 'Hide' : 'Show'} past leads · {past.length}
              </Text>
            </Pressable>
            {pastOpen ? past.slice(0, pastLimit).map((l) => rowFor(l, true)) : null}
            {pastOpen ? moreBtn(pastKey, past.length, pastLimit) : null}
          </>
        ) : null}
        {upcoming.slice(0, upLimit).map((l, i) => rowFor(l, afterHeading || past.length > 0 || i > 0))}
        {moreBtn(key, upcoming.length, upLimit)}
      </>
    );
  };

  /**
   * A banquet's leads: one collapsible part per remark (078), in the order the
   * remarks were made, then the leads with no remark listed as usual, with no
   * heading. A banquet where no lead has a remark looks as it always did.
   */
  const banquetLeads = (g: Group) => {
    const known = new Set(labels.map((l) => l.id));
    const parts = labels
      .map((lb) => ({ label: lb, leads: g.leads.filter((l) => l.label_id === lb.id) }))
      .filter((part) => part.leads.length > 0);
    const rest = g.leads.filter((l) => !l.label_id || !known.has(l.label_id));
    return (
      <>
        {parts.map((part, i) => {
          const key = `${g.id}:${part.label.id}`;
          const open = !!query.trim() || openIds.has(key);
          const c = labelColor(labels, part.label.id);
          const fresh = part.leads.filter((l) => !l.touched_at).length;
          return (
            <View key={part.label.id}>
              <Pressable
                onPress={() => toggle(key)}
                style={({ pressed }) => [styles.subHead, i > 0 && styles.leadDivided, pressed && { backgroundColor: T.soft }]}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={`${part.label.name}, ${part.leads.length} leads`}
              >
                <View style={[styles.subDot, { backgroundColor: c.color }]} />
                <Text style={styles.subName} numberOfLines={1}>
                  {part.label.name}
                  <Text style={styles.subCount}>{`  ${part.leads.length}`}</Text>
                  {fresh ? <Text style={styles.groupNew}>{`  ·  ${fresh} new`}</Text> : null}
                </Text>
                <Chevron open={open} color={T.mute} />
              </Pressable>
              {open ? leadList(key, part.leads, true) : null}
            </View>
          );
        })}
        {rest.length ? leadList(g.id, rest, parts.length > 0) : null}
      </>
    );
  };

  const nextDate = (g: Group) => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const next = g.leads.find((l) => l.dof && l.dof >= today);
    return next?.dof ? format(parseISO(next.dof), 'd MMM') : null;
  };

  return (
    <View ref={keyboardRef} style={[screenChrome.root, { paddingBottom: keyboardInset }]}>
      <View style={screenChrome.headerRow}>
        <View style={styles.titleRow}>
          {showBack ? (
            <Pressable onPress={() => router.back()} style={styles.back} hitSlop={8} accessibilityLabel="Back">
              <Feather name="chevron-left" size={22} color={T.ink} />
            </Pressable>
          ) : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[screenChrome.title, styles.title]}>Navgrah Leads</Text>
            <Text style={screenChrome.subtitle}>
              {isLoading
                ? 'Loading…'
                : `${leads.length} ${leads.length === 1 ? 'lead' : 'leads'} · ${banquets.length} ${banquets.length === 1 ? 'banquet' : 'banquets'}`}
            </Text>
          </View>
        </View>
        {access.canAdd ? (
          <Pressable
            style={({ pressed }) => [screenChrome.primaryPill, pressed && { opacity: 0.9 }]}
            onPress={() => setSheet({ lead: null, banquetId: null })}
            accessibilityRole="button"
            accessibilityLabel="Add lead"
          >
            <Feather name="plus" size={16} color={T.white} />
            <Text style={screenChrome.primaryPillText}>Add lead</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.searchRow}>
        <View style={styles.searchWrap}>
          <Feather name="search" size={16} color={T.mute} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search name, number, function…"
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
        <Menu
          visible={menuFor === 'top'}
          onDismiss={() => setMenuFor(null)}
          anchor={
            <Pressable style={styles.sidePill} onPress={() => setMenuFor('top')} accessibilityLabel="Import or export">
              <Feather name="file-text" size={15} color={T.ink} />
              <Text style={styles.sidePillText}>Excel</Text>
            </Pressable>
          }
          contentStyle={styles.menu}
        >
          {access.canAdd && access.canList('add') ? (
            <Menu.Item
              leadingIcon="tray-arrow-down"
              title="Import from Excel"
              onPress={() => {
                setMenuFor(null);
                setImporting({ target: null });
              }}
            />
          ) : null}
          <Menu.Item
            leadingIcon="tray-arrow-up"
            title={query.trim() ? 'Export these' : 'Export all'}
            onPress={() => {
              setMenuFor(null);
              void doExport(groups, 'Navgrah Leads');
            }}
          />
        </Menu>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {isLoading ? (
          <ActivityIndicator color={T.charcoal} style={{ marginTop: 40 }} />
        ) : groups.length === 0 && !query.trim() ? (
          <View style={styles.empty}>
            <NavgrahLogo size={44} color={T.ink} bg={T.soft} />
            <Text style={styles.emptyTitle}>No leads yet</Text>
            <Text style={styles.emptySub}>Add a banquet below, then add leads or import them from Excel.</Text>
          </View>
        ) : groups.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No matches</Text>
            <Text style={styles.emptySub}>Try a different search.</Text>
          </View>
        ) : (
          groups.map((g) => {
            const open = !!query.trim() || openIds.has(g.id);
            const next = nextDate(g);
            return (
              <View key={g.id} style={styles.group}>
                <Pressable
                  onPress={() => toggle(g.id)}
                  style={({ pressed }) => [styles.groupRow, pressed && { opacity: 0.85 }]}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${g.name}, ${g.leads.length} leads`}
                >
                  <View style={styles.groupIcon}>
                    <Feather name={g.banquet ? 'home' : 'help-circle'} size={16} color={T.ink} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.groupName} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text style={styles.groupMeta} numberOfLines={1}>
                      {g.leads.length === 0
                        ? 'No leads yet'
                        : `${g.leads.length} ${g.leads.length === 1 ? 'lead' : 'leads'}${next ? ` · next ${next}` : ''}`}
                      {g.leads.some((l) => !l.touched_at) ? (
                        <Text style={styles.groupNew}>{`  ·  ${g.leads.filter((l) => !l.touched_at).length} new`}</Text>
                      ) : null}
                    </Text>
                  </View>
                  <Menu
                    visible={menuFor === g.id}
                    onDismiss={() => setMenuFor(null)}
                    anchor={
                      <Pressable onPress={() => setMenuFor(g.id)} style={styles.dots} hitSlop={6} accessibilityLabel={`More for ${g.name}`}>
                        <Feather name="more-vertical" size={16} color={T.ink} />
                      </Pressable>
                    }
                    contentStyle={styles.menu}
                  >
                    {g.banquet && access.can('add', { target: g.banquet.id }) ? (
                      <Menu.Item
                        leadingIcon="plus"
                        title="Add a lead here"
                        onPress={() => {
                          setMenuFor(null);
                          setSheet({ lead: null, banquetId: g.banquet!.id });
                        }}
                      />
                    ) : null}
                    {g.leads.some((l) => l.contact) ? (
                      <Menu.Item
                        leadingIcon="account-plus-outline"
                        title="Save all to phone"
                        onPress={() => {
                          setMenuFor(null);
                          void saveAllToPhone(g);
                        }}
                      />
                    ) : null}
                    {g.banquet && access.can('add', { target: g.banquet.id }) ? (
                      <Menu.Item
                        leadingIcon="tray-arrow-down"
                        title="Import into this"
                        onPress={() => {
                          setMenuFor(null);
                          setImporting({ target: g.banquet });
                        }}
                      />
                    ) : null}
                    {g.leads.length && access.canEdit && access.canList('edit') ? (
                      <Menu.Item
                        leadingIcon="arrow-right-bold-box-outline"
                        title={query.trim() ? `Move these ${g.leads.length} to a banquet` : 'Move all to a banquet'}
                        onPress={() => {
                          setMenuFor(null);
                          setMoving(g);
                        }}
                      />
                    ) : null}
                    {g.leads.length ? (
                      <Menu.Item
                        leadingIcon="tray-arrow-up"
                        title="Export"
                        onPress={() => {
                          setMenuFor(null);
                          void doExport([g], `${g.name} leads`);
                        }}
                      />
                    ) : null}
                    {deletableIn(g).length ? (
                      <Menu.Item
                        leadingIcon="delete-sweep-outline"
                        title={query.trim() ? `Delete these ${deletableIn(g).length} leads` : 'Delete all leads'}
                        titleStyle={{ color: T.coral }}
                        onPress={() => {
                          setMenuFor(null);
                          removeAllLeads(g);
                        }}
                      />
                    ) : null}
                    {g.banquet && access.canList('delete') ? (
                      <Menu.Item
                        leadingIcon="trash-can-outline"
                        title="Remove banquet"
                        onPress={() => {
                          setMenuFor(null);
                          removeBanquet(g);
                        }}
                      />
                    ) : null}
                  </Menu>
                  <Chevron open={open} color={T.mute} />
                </Pressable>

                {open && g.leads.length > 0 ? (
                  <DropdownBody>
                    <View style={styles.listCard}>
                      {banquetLeads(g)}
                    </View>
                  </DropdownBody>
                ) : null}
              </View>
            );
          })
        )}

        {/* Banquets are added here, on the list. */}
        {!isLoading && !query.trim() && access.canList('add') ? (
          newBanquet === null ? (
            <Pressable style={styles.addBtn} onPress={() => setNewBanquet('')} accessibilityRole="button">
              <Feather name="plus" size={15} color={T.ink} />
              <Text style={styles.addText}>Add banquet</Text>
            </Pressable>
          ) : (
            <View style={styles.newRow}>
              <PaperOutlinedField
                label="Banquet name"
                value={newBanquet}
                onChangeText={setNewBanquet}
                style={{ flex: 1 }}
                maxLength={120}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => void saveBanquet()}
              />
              <Pressable style={styles.dots} onPress={() => setNewBanquet(null)} accessibilityLabel="Cancel">
                <Feather name="x" size={16} color={T.inkSoft} />
              </Pressable>
              <Pressable style={[styles.dots, { backgroundColor: T.charcoal }]} onPress={() => void saveBanquet()} disabled={addingBanquet} accessibilityLabel="Save banquet">
                {addingBanquet ? <ActivityIndicator color={T.white} /> : <Feather name="check" size={16} color={T.white} />}
              </Pressable>
            </View>
          )
        ) : null}

        {!isLoading && leads.length > 0 ? (
          <Text style={styles.hint}>Blue “NEW” leads haven’t been called, messaged or edited yet · Tap a number to call · the green icon opens WhatsApp · the person icon saves a lead to your phone · tap a lead for details</Text>
        ) : null}
      </ScrollView>

      {sheet ? (
        <LeadSheet
          lead={sheet.lead}
          banquets={banquets}
          defaultBanquetId={sheet.banquetId}
          labels={labels}
          onLabelCreated={(l) => setLabels((list) => (list.some((x) => x.id === l.id) ? list : [...list, l]))}
          onLabelsChanged={() => void load()}
          onDismiss={() => setSheet(null)}
          onSaved={(m) => {
            setSnack(m);
            void load();
          }}
        />
      ) : null}

      {moving ? (
        <MoveLeadsSheet
          fromName={moving.name}
          fromId={moving.banquet?.id ?? null}
          leadIds={moving.leads.map((l) => l.id)}
          banquets={banquets}
          onDismiss={() => setMoving(null)}
          onDone={(m) => {
            setSnack(m);
            void load();
          }}
        />
      ) : null}

      {importing ? (
        <LeadsImportSheet
          banquets={banquets}
          target={importing.target}
          onDismiss={() => setImporting(null)}
          onDone={(m) => {
            setSnack(m);
            void load();
          }}
        />
      ) : null}

      <Snackbar visible={!!snack} onDismiss={() => setSnack('')} duration={3000} wrapperStyle={{ marginBottom: 90 }}>
        {snack}
      </Snackbar>
    </View>
  );
}

/**
 * One lead. Memoised: with hundreds of leads, typing in search or opening a
 * banquet would otherwise redraw every row.
 */
const LeadRow = memo(function LeadRow({
  lead: l,
  divided,
  onOpen,
  onSave,
  onWhatsApp,
  onCall,
}: {
  lead: Lead;
  divided: boolean;
  onOpen: (lead: Lead) => void;
  onSave: (lead: Lead) => void;
  onWhatsApp: (lead: Lead, phone: string) => void;
  onCall: (lead: Lead, phone: string) => void;
}) {
  const phones = leadPhones(l.contact);
  // Nobody has called, WhatsApped, saved or edited it yet.
  const isNew = !l.touched_at;
  return (
    <Pressable
      onPress={() => onOpen(l)}
      style={({ pressed }) => [
        styles.lead,
        divided && styles.leadDivided,
        isNew && styles.leadNew,
        pressed && { backgroundColor: T.soft },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${l.name ?? 'Lead'}${l.function ? `, ${l.function}` : ''}`}
    >
      {isNew ? <View style={styles.newBar} /> : null}
      <View style={[styles.dateBox, isNew && styles.dateBoxNew]}>
        {l.dof ? (
          <>
            <Text style={styles.dateDay}>{format(parseISO(l.dof), 'd')}</Text>
            <Text style={styles.dateMon}>{format(parseISO(l.dof), 'MMM')}</Text>
            <Text style={styles.dateYear}>{format(parseISO(l.dof), 'yy')}</Text>
          </>
        ) : (
          <Text style={styles.dateMon}>—</Text>
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.nameLine}>
          {isNew ? (
            <View style={styles.newPill}>
              <Text style={styles.newPillText}>NEW</Text>
            </View>
          ) : null}
          <Text style={[styles.leadName, { flexShrink: 1 }]} numberOfLines={1}>
            {l.name || 'No name'}
            {l.function ? <Text style={styles.leadFn}>{`  ·  ${l.function}`}</Text> : null}
          </Text>
        </View>
        {phones.length ? (
          <Text style={styles.leadPhone} numberOfLines={2}>
            <Feather name="phone" size={12} color={T.blue} />{' '}
            {phones.map((p, i) => (
              <Text key={i}>
                {i > 0 ? <Text style={styles.leadPhoneSep}>{'  ·  '}</Text> : null}
                <Text onPress={() => onCall(l, p)} accessibilityRole="link" accessibilityLabel={`Call ${p}`}>
                  {p}
                </Text>
              </Text>
            ))}
          </Text>
        ) : null}
        {l.remarks ? (
          <Text style={styles.leadRemarks} numberOfLines={2}>
            {l.remarks}
          </Text>
        ) : null}
        {l.remarks_voice_path ? (
          <Text style={styles.leadVoice}>
            <Feather name="mic" size={11} color={T.inkSoft} /> Voice note{l.remarks_voice_ms ? ` · ${clipTime(l.remarks_voice_ms)}` : ''}
          </Text>
        ) : null}
        <Text style={styles.leadBy} numberOfLines={1}>
          Added by {l.created_by_name || 'someone'} · {format(parseISO(l.created_at), 'd MMM')}
        </Text>
      </View>
      {phones.length ? (
        <View style={styles.rowBtns}>
          <Pressable
            onPress={() => onWhatsApp(l, phones[0])}
            style={styles.saveBtn}
            hitSlop={4}
            accessibilityLabel={`WhatsApp ${l.name ?? 'this lead'}`}
          >
            <MaterialCommunityIcons name="whatsapp" size={18} color={WHATSAPP_GREEN} />
          </Pressable>
          <Pressable
            onPress={() => onSave(l)}
            style={styles.saveBtn}
            hitSlop={4}
            accessibilityLabel={`Save ${l.name ?? 'this lead'} to phone`}
          >
            <Feather name="user-plus" size={16} color={T.ink} />
          </Pressable>
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0, marginRight: 10 },
  // Smaller than other screen titles so "Navgrah Leads" fits; wraps on small phones.
  title: { fontSize: 24, lineHeight: 29 },
  back: { width: 32, height: 40, justifyContent: 'center', marginLeft: -8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginBottom: 12 },
  searchWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    borderRadius: 16,
    paddingHorizontal: 14,
    backgroundColor: T.card,
    ...screenChrome.card,
  },
  search: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 14, color: T.ink },
  sidePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: T.card,
    ...screenChrome.card,
  },
  sidePillText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  menu: { backgroundColor: T.card, borderRadius: 14 },
  body: { paddingHorizontal: 20, paddingBottom: 130 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 10 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyTitle: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink, marginTop: 4 },
  emptySub: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center' },
  group: { marginBottom: 10 },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: T.card,
    borderRadius: 18,
    paddingVertical: 11,
    paddingHorizontal: 12,
    ...screenChrome.card,
  },
  groupIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  groupName: { fontFamily: 'Inter_700Bold', fontSize: 15.5, color: T.ink },
  groupMeta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  groupNew: { fontFamily: 'Inter_600SemiBold', color: T.blue },
  // A lead nobody has worked on yet (050).
  leadNew: { backgroundColor: '#F3F7FF' },
  newBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: T.blue },
  dateBoxNew: { backgroundColor: T.blueSoft },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  newPill: { backgroundColor: T.blue, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  newPillText: { fontFamily: 'Inter_700Bold', fontSize: 10, color: T.white, letterSpacing: 0.4 },
  dots: { width: 36, height: 36, borderRadius: 12, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  listCard: { marginTop: 8, backgroundColor: T.card, borderRadius: 18, overflow: 'hidden', ...screenChrome.card },
  lead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 12 },
  leadDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.hairline },
  dateYear: { fontFamily: 'Inter_500Medium', fontSize: 10, color: T.mute, lineHeight: 12 },
  dateBox: { width: 46, height: 54, borderRadius: 12, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  dateDay: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink, lineHeight: 19 },
  dateMon: { fontFamily: 'Inter_600SemiBold', fontSize: 11, color: T.inkSoft, textTransform: 'uppercase' },
  leadName: { fontFamily: 'Inter_700Bold', fontSize: 14.5, color: T.ink },
  leadFn: { fontFamily: 'Inter_500Medium', color: T.inkSoft },
  leadPhone: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.blue, marginTop: 3 },
  leadPhoneSep: { color: T.mute },
  leadVoice: { fontFamily: 'Inter_500Medium', fontSize: 12, color: T.inkSoft, marginTop: 3 },
  leadBy: { fontFamily: 'Inter_400Regular', fontSize: 11.5, color: T.mute, marginTop: 3 },
  more: {
    paddingVertical: 13,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: T.hairline,
  },
  pastDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.hairline },
  // A remark's part inside a banquet (078).
  subHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: '#FAFBFC' },
  subDot: { width: 10, height: 10, borderRadius: 5 },
  subName: { flex: 1, fontFamily: 'Inter_700Bold', fontSize: 14, color: T.ink },
  subCount: { fontFamily: 'Inter_600SemiBold', color: T.mute },
  moreText: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.ink },
  leadRemarks: { fontFamily: 'Inter_400Regular', fontSize: 13, color: T.inkSoft, marginTop: 3, lineHeight: 18 },
  rowBtns: { flexDirection: 'row', gap: 6 },
  saveBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: T.soft2,
    marginTop: 2,
    marginBottom: 6,
  },
  addText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  newRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2, marginBottom: 6 },
  hint: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute, textAlign: 'center', marginTop: 10 },
});
