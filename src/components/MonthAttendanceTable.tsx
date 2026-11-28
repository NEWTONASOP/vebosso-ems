// ============================================================================
// VEBOSSO EMS — A person's whole month of attendance as a table
// Shown in the attendance panel's "Month" view: ‹ month ›, a one-line summary,
// every day with check-in / check-out / hours / what the day was (and the
// check-in plan and check-out report under it), and a PDF.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { addMonths, format, startOfMonth } from 'date-fns';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { Alert } from '../lib/alert';
import { buildMonth, distanceText, fetchMonthDistances, hoursText, MONTH_DAY_LABEL, MonthDayKind, shareMonthPdf } from '../lib/attendanceMonth';
import { formatDistance } from '../lib/locationTrail';
import { LeaveRequest, WorkLog } from '../types/database';

const KIND_COLOR: Partial<Record<MonthDayKind, string>> = {
  absent: T.coral,
  leave: T.violet,
  pending: T.amber,
  rejected: T.amber,
  working: T.amber,
};

export function MonthAttendanceTable({
  personId,
  personName,
  month,
  onChangeMonth,
  logs,
  leaves,
  loading,
}: {
  personId: string;
  personName: string;
  month: Date;
  onChangeMonth: (m: Date) => void;
  logs: WorkLog[];
  leaves: LeaveRequest[];
  loading: boolean;
}) {
  const today = format(new Date(), 'yyyy-MM-dd');
  // Km per day, read separately (location points) so the table shows at once.
  const [distances, setDistances] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    let active = true;
    setDistances(null);
    fetchMonthDistances(personId, month)
      .then((d) => active && setDistances(d))
      .catch(() => active && setDistances({}));
    return () => {
      active = false;
    };
  }, [personId, month]);
  const { days, summary } = useMemo(
    () => buildMonth(month, logs, leaves, today, distances ?? {}),
    [month, logs, leaves, today, distances],
  );
  const [sharing, setSharing] = useState(false);
  const isThisMonth = format(month, 'yyyy-MM') === today.slice(0, 7);

  const pdf = async () => {
    setSharing(true);
    try {
      await shareMonthPdf(personName, month, days, summary);
    } catch (e: any) {
      Alert.alert('Could not make the PDF', e?.message || 'Try again.');
    } finally {
      setSharing(false);
    }
  };

  return (
    <View>
      <View style={styles.head}>
        <Pressable onPress={() => onChangeMonth(startOfMonth(addMonths(month, -1)))} hitSlop={8} style={styles.arrow} accessibilityLabel="Previous month">
          <Feather name="chevron-left" size={18} color={T.ink} />
        </Pressable>
        <Text style={styles.month}>{format(month, 'MMMM yyyy')}</Text>
        <Pressable
          onPress={() => onChangeMonth(startOfMonth(addMonths(month, 1)))}
          disabled={isThisMonth}
          hitSlop={8}
          style={[styles.arrow, isThisMonth && { opacity: 0.3 }]}
          accessibilityLabel="Next month"
        >
          <Feather name="chevron-right" size={18} color={T.ink} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable style={[styles.pdf, (sharing || loading || !distances) && { opacity: 0.6 }]} onPress={() => void pdf()} disabled={sharing || loading || !distances}>
          {sharing ? <ActivityIndicator size="small" color={T.ink} /> : <Feather name="download" size={14} color={T.ink} />}
          <Text style={styles.pdfText}>PDF</Text>
        </Pressable>
      </View>

      <Text style={styles.summary}>
        {loading
          ? 'Loading…'
          : `${summary.present} present · ${summary.leave} leave · ${summary.absent} absent · ${summary.hours.toFixed(1)} h · ${distances ? `${formatDistance(summary.km)} travelled` : 'distance…'}`}
      </Text>

      <View style={styles.table}>
        <View style={[styles.row, styles.headRow]}>
          <Text style={[styles.th, styles.cDate]}>Date</Text>
          <Text style={[styles.th, styles.cTime]}>In</Text>
          <Text style={[styles.th, styles.cTime]}>Out</Text>
          <Text style={[styles.th, styles.cHours]}>Hrs</Text>
          <Text style={[styles.th, styles.cKm]}>Dist</Text>
          <Text style={[styles.th, styles.cDay]}>Day</Text>
        </View>
        {days.map((d) => {
          const off = d.kind === 'sunday' || d.kind === 'upcoming';
          return (
            <View key={d.key} style={[styles.dayBlock, d.kind === 'sunday' && styles.sundayRow, d.key === today && styles.todayRow]}>
              <View style={styles.cells}>
                <Text style={[styles.td, styles.cDate, off && styles.muted]}>{format(d.date, 'd EEE')}</Text>
                <Text style={[styles.td, styles.cTime]}>{d.checkIn ?? ''}</Text>
                <Text style={[styles.td, styles.cTime]}>{d.checkOut ?? ''}</Text>
                <Text style={[styles.td, styles.cHours]}>{hoursText(d.hours)}</Text>
                <Text style={[styles.td, styles.cKm]} numberOfLines={1}>{distanceText(d.km)}</Text>
                <Text style={[styles.td, styles.cDay, off && styles.muted, KIND_COLOR[d.kind] ? { color: KIND_COLOR[d.kind] } : null]} numberOfLines={1}>
                  {MONTH_DAY_LABEL[d.kind]}
                </Text>
              </View>
              {d.plan ? (
                <View style={styles.noteBox}>
                  <Text style={styles.noteLabel}>Check-in plan</Text>
                  <Text style={styles.note} selectable>
                    {d.plan}
                  </Text>
                </View>
              ) : null}
              {d.report ? (
                <View style={styles.noteBox}>
                  <Text style={styles.noteLabel}>Check-out report</Text>
                  <Text style={styles.note} selectable>
                    {d.report}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  arrow: { width: 30, height: 30, borderRadius: 10, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  month: { fontFamily: 'Inter_700Bold', fontSize: 15, color: T.ink, minWidth: 120, textAlign: 'center' },
  pdf: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: T.soft },
  pdfText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  summary: { fontFamily: 'Inter_500Medium', fontSize: 12.5, color: T.inkSoft, marginVertical: 8 },
  table: { borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: T.hairline },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.hairline },
  headRow: { backgroundColor: T.soft },
  dayBlock: { paddingVertical: 7, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.hairline },
  cells: { flexDirection: 'row', alignItems: 'center' },
  noteBox: { marginTop: 6, marginLeft: 46, backgroundColor: T.soft, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 8 },
  noteLabel: { fontFamily: 'Inter_700Bold', fontSize: 10, color: T.mute, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 2 },
  note: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.ink, lineHeight: 17 },
  sundayRow: { backgroundColor: '#F7F8FA' },
  todayRow: { backgroundColor: T.blueSoft },
  th: { fontFamily: 'Inter_700Bold', fontSize: 10.5, color: T.mute, textTransform: 'uppercase', letterSpacing: 0.3 },
  td: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.ink },
  muted: { color: T.mute },
  cDate: { width: 46 },
  cTime: { width: 58 },
  cHours: { width: 36, textAlign: 'right', paddingRight: 4 },
  cKm: { width: 54, textAlign: 'right', paddingRight: 8 },
  cDay: { flex: 1, minWidth: 0 },
});
