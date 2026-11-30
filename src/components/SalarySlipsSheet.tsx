// ============================================================================
// VEBOSSO EMS — Salary slips for one person
//   owner: the list of their slips; make one for a month (attendance filled
//          from EMS, then corrected), save it as a draft or issue it, change
//          and issue again, share the PDF or send it on WhatsApp
//   self:  their issued slips, each as a PDF
// Everything stays in this one sheet (list ↔ slip), never a sheet on a sheet.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { addMonths, format, getDaysInMonth, isAfter, parseISO, startOfMonth, subMonths } from 'date-fns';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { Alert } from '../lib/alert';
import { fetchMonthlySalary } from '../lib/employeeRecords';
import {
  attendanceFromEms,
  BASIS_LABEL,
  computeSlip,
  DayBasis,
  deleteDraftSlip,
  fetchSlips,
  issueSlip,
  monthRange,
  SalarySlip,
  saveSlip,
  sendSlipOnWhatsApp,
  shareSlipPdf,
  SlipInput,
  SlipLine,
} from '../lib/salarySlips';
import { useAuthStore } from '../store/authStore';
import { useWorkStore } from '../store/workStore';
import { SheetFrame } from './SheetFrame';
import { SmoothTextInput as TextInput } from './SmoothTextInput';

const inr = (n: number | string) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const int = (t: string) => Math.max(0, parseInt(t.replace(/\D/g, ''), 10) || 0);
const money = (t: string) => {
  const n = Number(t.replace(/[,\s₹]/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

type Editing = { slip: SalarySlip | null; month: Date };

export function SalarySlipsSheet({
  userId,
  userName,
  mode,
  onDismiss,
}: {
  userId: string;
  userName: string;
  mode: 'owner' | 'self';
  onDismiss: () => void;
}) {
  const [slips, setSlips] = useState<SalarySlip[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  // Owner: the month for a new slip (salary is usually for last month).
  const [newMonth, setNewMonth] = useState(() => startOfMonth(subMonths(new Date(), 1)));
  const [sharing, setSharing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetchSlips(userId);
    if (res.success) setSlips(res.data);
    else setError(res.error);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openMonth = (m: Date) => {
    const key = format(m, 'yyyy-MM-dd');
    setEditing({ slip: slips?.find((s) => s.month === key) ?? null, month: m });
  };

  const pdf = async (s: SalarySlip) => {
    setSharing(s.id);
    try {
      await shareSlipPdf(s);
    } catch (e: any) {
      Alert.alert('Could not make the PDF', e?.message || 'Try again.');
    } finally {
      setSharing(null);
    }
  };

  if (editing && mode === 'owner') {
    return (
      <SlipEditor
        userId={userId}
        userName={userName}
        start={editing}
        onBack={() => {
          setEditing(null);
          void load();
        }}
        onDismiss={onDismiss}
      />
    );
  }

  const canForward = !isAfter(addMonths(newMonth, 1), startOfMonth(new Date()));
  const newKey = format(newMonth, 'yyyy-MM-dd');
  const hasNew = !!slips?.some((s) => s.month === newKey);

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title="Salary slips"
      subtitle={mode === 'owner' ? userName : 'Your slips, as PDFs'}
      icon="file-text"
      iconColor={T.green}
      iconBg={T.greenSoft}
      footer={
        mode === 'owner' ? (
          <View style={styles.newRow}>
            <Pressable style={styles.arrow} onPress={() => setNewMonth((m) => subMonths(m, 1))} hitSlop={6} accessibilityLabel="Previous month">
              <Feather name="chevron-left" size={18} color={T.ink} />
            </Pressable>
            <Text style={styles.newMonth}>{format(newMonth, 'MMM yyyy')}</Text>
            <Pressable
              style={[styles.arrow, !canForward && { opacity: 0.3 }]}
              onPress={() => canForward && setNewMonth((m) => addMonths(m, 1))}
              disabled={!canForward}
              hitSlop={6}
              accessibilityLabel="Next month"
            >
              <Feather name="chevron-right" size={18} color={T.ink} />
            </Pressable>
            <Pressable style={styles.primary} onPress={() => openMonth(newMonth)} disabled={!slips}>
              <Text style={styles.primaryText}>{hasNew ? 'Open slip' : 'Make slip'}</Text>
            </Pressable>
          </View>
        ) : undefined
      }
    >
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!slips && !error ? <ActivityIndicator color={T.charcoal} style={{ marginVertical: 24 }} /> : null}
      {slips && !slips.length ? (
        <Text style={styles.empty}>{mode === 'owner' ? 'No slips yet. Pick a month below and make one.' : 'No salary slips yet.'}</Text>
      ) : null}
      {slips?.map((s) => (
        <Pressable
          key={s.id}
          style={({ pressed }) => [styles.slipRow, pressed && { backgroundColor: T.soft }]}
          onPress={() => (mode === 'owner' ? setEditing({ slip: s, month: parseISO(s.month) }) : void pdf(s))}
          accessibilityRole="button"
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.slipMonth}>{format(parseISO(s.month), 'MMMM yyyy')}</Text>
            <Text style={styles.slipMeta} numberOfLines={1}>
              {s.number} · {s.paid_days} paid days{s.revision ? ' · revised' : ''}
            </Text>
          </View>
          <Text style={styles.slipNet}>{inr(s.net)}</Text>
          {mode === 'owner' ? (
            <View style={[styles.chip, s.status === 'issued' ? styles.chipIssued : styles.chipDraft]}>
              <Text style={[styles.chipText, { color: s.status === 'issued' ? T.green : T.inkSoft }]}>
                {s.status === 'issued' ? 'Issued' : 'Draft'}
              </Text>
            </View>
          ) : sharing === s.id ? (
            <ActivityIndicator size="small" color={T.ink} />
          ) : (
            <Feather name="download" size={17} color={T.ink} />
          )}
        </Pressable>
      ))}
    </SheetFrame>
  );
}

// ---------------------------------------------------------------------------

function SlipEditor({
  userId,
  userName,
  start,
  onBack,
  onDismiss,
}: {
  userId: string;
  userName: string;
  start: Editing;
  onBack: () => void;
  onDismiss: () => void;
}) {
  const me = useAuthStore((s) => s.profile);
  const { fetchWorkHistory, fetchLeaveInRange } = useWorkStore.getState();
  const month = start.month;
  const [slip, setSlip] = useState<SalarySlip | null>(start.slip);
  // All boxes as typed; numbers are read from them.
  const [salary, setSalary] = useState(start.slip ? String(Number(start.slip.monthly_salary)) : '');
  const [basis, setBasis] = useState<DayBasis>(start.slip?.day_basis ?? '26');
  const [days, setDays] = useState({
    present_days: String(start.slip?.present_days ?? ''),
    off_days: String(start.slip?.off_days ?? ''),
    leave_days: String(start.slip?.leave_days ?? ''),
    paid_leave_days: String(start.slip?.paid_leave_days ?? '0'),
    absent_days: String(start.slip?.absent_days ?? ''),
  });
  const toText = (lines: SlipLine[]) => lines.map((l) => ({ label: l.label, amount: String(l.amount) }));
  const [additions, setAdditions] = useState(toText(start.slip?.additions ?? []));
  const [deductions, setDeductions] = useState(toText(start.slip?.deductions ?? []));
  const [note, setNote] = useState(start.slip?.note ?? '');
  const [loadingEms, setLoadingEms] = useState(false);
  const [busy, setBusy] = useState<'save' | 'issue' | 'pdf' | 'wa' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [waOpen, setWaOpen] = useState(false);
  const [waNumber, setWaNumber] = useState('');
  const [dirty, setDirty] = useState(!start.slip);

  const fillFromEms = useCallback(async () => {
    setLoadingEms(true);
    const { start: from, end } = monthRange(month);
    const [logs, leaves] = await Promise.all([fetchWorkHistory(userId, from, end), fetchLeaveInRange(userId, from, end)]);
    setLoadingEms(false);
    if (!logs.success) return setError(logs.error || 'Could not read attendance');
    const a = attendanceFromEms(month, logs.data, leaves.success ? leaves.data : []);
    setDays((d) => ({
      ...d,
      present_days: String(a.present_days),
      off_days: String(a.off_days),
      leave_days: String(a.leave_days),
      absent_days: String(a.absent_days),
    }));
    setDirty(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, month]);

  // A new slip starts from EMS's attendance and the person's monthly salary.
  useEffect(() => {
    if (start.slip) return;
    void fillFromEms();
    void fetchMonthlySalary(userId).then((r) => r.success && r.data != null && setSalary(String(r.data)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input: SlipInput = useMemo(
    () => ({
      monthly_salary: money(salary),
      day_basis: basis,
      present_days: int(days.present_days),
      off_days: int(days.off_days),
      leave_days: int(days.leave_days),
      paid_leave_days: int(days.paid_leave_days),
      absent_days: int(days.absent_days),
      additions: additions.map((l) => ({ label: l.label, amount: money(l.amount) })),
      deductions: deductions.map((l) => ({ label: l.label, amount: money(l.amount) })),
      note,
    }),
    [salary, basis, days, additions, deductions, note],
  );
  const c = computeSlip(month, input);

  const edit = <K,>(set: (v: K) => void) => (v: K) => {
    set(v);
    setDirty(true);
    setNotice('');
  };

  const save = async (): Promise<SalarySlip | null> => {
    setError('');
    if (!input.monthly_salary) {
      setError('Enter the monthly salary');
      return null;
    }
    const res = await saveSlip(userId, month, input, slip);
    if (!res.success) {
      setError(res.error);
      return null;
    }
    setSlip(res.data);
    setDirty(false);
    return res.data;
  };

  const onSave = async () => {
    setBusy('save');
    const s = await save();
    setBusy(null);
    if (s) setNotice(s.status === 'issued' ? 'Saved. Issue again to send the change to them.' : 'Saved as draft');
  };

  const onIssue = () => {
    const again = slip?.status === 'issued';
    Alert.alert(
      again ? 'Issue the changed slip?' : 'Issue this slip?',
      `${userName} will see it and be told. ${format(month, 'MMMM')} will be marked paid: ${inr(c.net)}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: again ? 'Issue again' : 'Issue',
          onPress: async () => {
            if (!me) return;
            setBusy('issue');
            const s = dirty || !slip ? await save() : slip;
            const res = s ? await issueSlip(s, { id: me.id, name: me.full_name }) : null;
            setBusy(null);
            if (!res) return;
            if (!res.success) return setError(res.error);
            setSlip(res.data);
            setDirty(false);
            setNotice(`Issued · ${format(month, 'MMMM')} marked paid`);
          },
        },
      ],
    );
  };

  const withSaved = async (key: 'pdf' | 'wa', run: (s: SalarySlip) => Promise<unknown>) => {
    setBusy(key);
    setError('');
    try {
      const s = dirty || !slip ? await save() : slip;
      if (s) await run(s);
    } catch (e: any) {
      setError(e?.message || 'Could not make the PDF');
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = () => {
    if (!slip) return onBack();
    Alert.alert('Delete this draft?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteDraftSlip(slip);
          if (!res.success) return setError(res.error);
          onBack();
        },
      },
    ]);
  };

  const dayBox = (key: keyof typeof days, label: string) => (
    <View style={styles.dayBox}>
      <Text style={styles.dayLabel} numberOfLines={1}>
        {label}
      </Text>
      <TextInput
        value={days[key]}
        onChangeText={edit((t: string) => setDays((d) => ({ ...d, [key]: t.replace(/\D/g, '') })))}
        keyboardType="number-pad"
        maxLength={2}
        style={styles.dayInput}
        selectTextOnFocus
        accessibilityLabel={label}
      />
    </View>
  );

  const lines = (
    title: string,
    list: { label: string; amount: string }[],
    set: (v: { label: string; amount: string }[]) => void,
    placeholder: string,
  ) => (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>{title}</Text>
      {list.map((l, i) => (
        <View key={i} style={styles.lineRow}>
          <TextInput
            value={l.label}
            onChangeText={edit((t: string) => set(list.map((x, j) => (j === i ? { ...x, label: t } : x))))}
            placeholder={placeholder}
            placeholderTextColor={T.mute}
            maxLength={80}
            style={[styles.input, { flex: 1 }]}
          />
          <TextInput
            value={l.amount}
            onChangeText={edit((t: string) => set(list.map((x, j) => (j === i ? { ...x, amount: t } : x))))}
            placeholder="₹"
            placeholderTextColor={T.mute}
            keyboardType="decimal-pad"
            maxLength={10}
            style={[styles.input, styles.amountInput]}
          />
          <Pressable onPress={edit(() => set(list.filter((_, j) => j !== i)))} hitSlop={8} accessibilityLabel="Remove">
            <Feather name="x" size={16} color={T.mute} />
          </Pressable>
        </View>
      ))}
      <Pressable onPress={edit(() => set([...list, { label: '', amount: '' }]))} style={styles.addLine} hitSlop={4}>
        <Feather name="plus" size={14} color={T.blue} />
        <Text style={styles.addLineText}>Add</Text>
      </Pressable>
    </View>
  );

  const issued = slip?.status === 'issued';

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title={`${format(month, 'MMMM yyyy')} slip`}
      subtitle={`${userName}${slip ? ` · ${slip.number}${issued ? ' · issued' : ' · draft'}` : ''}`}
      icon="file-text"
      iconColor={T.green}
      iconBg={T.greenSoft}
      footer={
        <View style={{ gap: 8 }}>
          {waOpen ? (
            <View style={styles.waRow}>
              <TextInput
                value={waNumber}
                onChangeText={setWaNumber}
                placeholder="WhatsApp number"
                placeholderTextColor={T.mute}
                keyboardType="phone-pad"
                maxLength={16}
                autoFocus
                style={[styles.input, { flex: 1 }]}
              />
              <Pressable
                style={[styles.smallBtn, busy === 'wa' && { opacity: 0.6 }]}
                disabled={busy !== null}
                onPress={() => void withSaved('wa', (s) => sendSlipOnWhatsApp(s, waNumber))}
              >
                {busy === 'wa' ? <ActivityIndicator size="small" color={T.white} /> : <Text style={styles.smallBtnText}>Send</Text>}
              </Pressable>
            </View>
          ) : null}
          <View style={styles.footRow}>
            <Pressable style={styles.ghost} onPress={() => void onSave()} disabled={busy !== null}>
              {busy === 'save' ? <ActivityIndicator size="small" color={T.ink} /> : <Text style={styles.ghostText}>{issued ? 'Save' : 'Save draft'}</Text>}
            </Pressable>
            <Pressable style={[styles.primary, { flex: 1 }]} onPress={onIssue} disabled={busy !== null}>
              {busy === 'issue' ? <ActivityIndicator size="small" color={T.white} /> : <Text style={styles.primaryText}>{issued ? 'Issue again' : 'Issue'}</Text>}
            </Pressable>
          </View>
        </View>
      }
    >
      <View style={styles.topRow}>
        <Pressable onPress={onBack} style={styles.backRow} hitSlop={6} accessibilityRole="button">
          <Feather name="chevron-left" size={16} color={T.blue} />
          <Text style={styles.linkText}>All slips</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => void withSaved('pdf', shareSlipPdf)} disabled={busy !== null} style={styles.iconBtn} accessibilityLabel="PDF">
          {busy === 'pdf' ? <ActivityIndicator size="small" color={T.ink} /> : <Feather name="download" size={16} color={T.ink} />}
        </Pressable>
        {Platform.OS !== 'web' ? (
          <Pressable onPress={() => setWaOpen((o) => !o)} style={styles.iconBtn} accessibilityLabel="Send on WhatsApp">
            <Feather name="send" size={16} color={T.ink} />
          </Pressable>
        ) : null}
        {!issued ? (
          <Pressable onPress={confirmDelete} style={styles.iconBtn} accessibilityLabel="Delete draft">
            <Feather name="trash-2" size={16} color={T.coral} />
          </Pressable>
        ) : null}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      {/* Salary and how the month is counted */}
      <View style={styles.block}>
        <Text style={styles.blockTitle}>Monthly salary</Text>
        <TextInput
          value={salary}
          onChangeText={edit(setSalary)}
          placeholder="₹ 0"
          placeholderTextColor={T.mute}
          keyboardType="decimal-pad"
          maxLength={10}
          style={styles.input}
        />
        <Text style={[styles.blockTitle, { marginTop: 12 }]}>Count the month as</Text>
        <View style={styles.basisRow}>
          {(['month', '26', '30'] as DayBasis[]).map((b) => (
            <Pressable key={b} onPress={() => edit(setBasis)(b)} style={[styles.basisBtn, basis === b && styles.basisOn]}>
              <Text style={[styles.basisText, basis === b && styles.basisTextOn]}>
                {b === 'month' ? `${getDaysInMonth(month)} days` : BASIS_LABEL[b]}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Attendance: from EMS, corrected by hand */}
      <View style={styles.block}>
        <View style={styles.blockHead}>
          <Text style={styles.blockTitle}>Attendance</Text>
          <Pressable onPress={() => void fillFromEms()} disabled={loadingEms} hitSlop={6}>
            {loadingEms ? <ActivityIndicator size="small" color={T.blue} /> : <Text style={styles.linkText}>Fill from EMS</Text>}
          </Pressable>
        </View>
        <View style={styles.dayGrid}>
          {dayBox('present_days', 'Present')}
          {dayBox('off_days', 'Sundays/off')}
          {dayBox('absent_days', 'Absent')}
          {dayBox('leave_days', 'Approved leaves')}
          {dayBox('paid_leave_days', 'Paid leaves allowed')}
        </View>
        <Text style={styles.hint}>Change any number EMS got wrong, e.g. worked but didn't check in → fewer absent.</Text>
      </View>

      {lines('Additions', additions, setAdditions, 'Incentive, overtime…')}
      {lines('Deductions', deductions, setDeductions, 'Advance, other…')}

      <View style={styles.block}>
        <Text style={styles.blockTitle}>Note (optional)</Text>
        <TextInput value={note} onChangeText={edit(setNote)} placeholder="Shown on the slip" placeholderTextColor={T.mute} maxLength={1000} multiline style={[styles.input, { minHeight: 44 }]} />
      </View>

      {/* The sums */}
      <View style={styles.sumCard}>
        <SumRow label={`Per day (${inr(input.monthly_salary)} ÷ ${c.basisDays})`} value={inr(c.perDay)} />
        <SumRow
          label={`Unpaid days (absent${input.leave_days > input.paid_leave_days ? ` + ${input.leave_days - input.paid_leave_days} leave over the allowed` : ''})`}
          value={String(c.unpaidDays)}
        />
        <SumRow label={`Paid days (${c.basisDays} − ${c.unpaidDays})`} value={String(c.paidDays)} />
        <SumRow label="Salary for the month" value={inr(c.earned)} />
        {c.additions ? <SumRow label="+ Additions" value={inr(c.additions)} /> : null}
        {c.deductions ? <SumRow label="− Deductions" value={inr(c.deductions)} /> : null}
        <View style={styles.netRow}>
          <Text style={styles.netLabel}>Net pay</Text>
          <Text style={styles.netValue}>{inr(c.net)}</Text>
        </View>
      </View>
    </SheetFrame>
  );
}

function SumRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.sumRow}>
      <Text style={styles.sumLabel}>{label}</Text>
      <Text style={styles.sumValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 8 },
  notice: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.green, marginBottom: 8 },
  empty: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.mute, textAlign: 'center', marginVertical: 24 },
  slipRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingHorizontal: 8, borderRadius: 12 },
  slipMonth: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.ink },
  slipMeta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  slipNet: { fontFamily: 'Inter_700Bold', fontSize: 15, color: T.ink },
  chip: { paddingHorizontal: 9, height: 24, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  chipIssued: { backgroundColor: T.greenSoft },
  chipDraft: { backgroundColor: T.soft },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 11.5 },
  newRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrow: { width: 34, height: 34, borderRadius: 11, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  newMonth: { fontFamily: 'Inter_700Bold', fontSize: 14, color: T.ink, minWidth: 72, textAlign: 'center' },
  primary: { flex: 1, height: 46, borderRadius: 999, backgroundColor: T.charcoal, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
  ghost: { height: 46, paddingHorizontal: 18, borderRadius: 999, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  footRow: { flexDirection: 'row', gap: 8 },
  waRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  smallBtn: { height: 42, paddingHorizontal: 16, borderRadius: 12, backgroundColor: T.charcoal, alignItems: 'center', justifyContent: 'center' },
  smallBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.white },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  linkText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.blue },
  iconBtn: { width: 36, height: 36, borderRadius: 11, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  block: { marginTop: 12 },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  blockTitle: { fontFamily: 'Inter_700Bold', fontSize: 11.5, color: T.mute, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 },
  input: {
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: T.soft2,
    paddingHorizontal: 12,
    fontFamily: 'Inter_500Medium',
    fontSize: 14.5,
    color: T.ink,
    backgroundColor: T.card,
  },
  amountInput: { width: 96, textAlign: 'right' },
  basisRow: { flexDirection: 'row', backgroundColor: T.soft2, borderRadius: 11, padding: 3, gap: 3 },
  basisBtn: { flex: 1, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  basisOn: { backgroundColor: T.card },
  basisText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  basisTextOn: { color: T.ink },
  dayGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dayBox: { width: '31%', flexGrow: 1 },
  dayLabel: { fontFamily: 'Inter_500Medium', fontSize: 12, color: T.inkSoft, marginBottom: 4 },
  dayInput: {
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: T.soft2,
    textAlign: 'center',
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
    color: T.ink,
    backgroundColor: T.card,
  },
  hint: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute, marginTop: 6 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  addLine: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 4 },
  addLineText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.blue },
  sumCard: { marginTop: 16, backgroundColor: T.soft, borderRadius: 14, padding: 12 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, gap: 8 },
  sumLabel: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 13, color: T.inkSoft },
  sumValue: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.ink },
  netRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.soft2, marginTop: 6, paddingTop: 8 },
  netLabel: { fontFamily: 'Inter_700Bold', fontSize: 15, color: T.ink },
  netValue: { fontFamily: 'Inter_700Bold', fontSize: 20, color: T.ink },
});
