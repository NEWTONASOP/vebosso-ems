// ============================================================================
// VEBOSSO EMS — Member attendance panel
// The date rail + day summary + timeline from the Attendance screen, reusable
// wherever one person is already in focus (team member sheets), so past days
// can be reviewed without leaving for the Attendance tab. With `showMonthView`,
// a Day / Month switch: Month shows the whole month as one table, with a PDF.
// ============================================================================

import { leaveCovers } from '../lib/leaveDates';
import { format, isSameDay, startOfMonth } from 'date-fns';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { DateRail } from './DateRail';
import { DayAction, DayHeaderCard } from './DayHeaderCard';
import { DayTimeline } from './DayTimeline';
import { InlineError } from './InlineError';
import { MemberLocationSection } from './MemberLocationSection';
import { MonthAttendanceTable } from './MonthAttendanceTable';
import { WorkLogDetail } from './WorkLogDetail';
import { AppTheme as T } from '../constants/theme';
import {
  buildDayTimeline,
  getDayStatus,
  getMonthRange,
  dayHasEnded,
} from '../lib/attendanceTimeline';
import { useWorkLogEvents } from '../lib/workLogEvents';
import { useWorkStore } from '../store/workStore';
import { useShallow } from 'zustand/react/shallow';
import { LeaveRequest, Task, WorkLog } from '../types/database';

const KEY = (d: Date) => format(d, 'yyyy-MM-dd');

interface MemberAttendancePanelProps {
  memberId: string;
  /** For remarks on their check-ins / check-outs (owner / manager views). */
  memberName?: string;
  /** Role accent used to mark today on the rail. */
  accentColor?: string;
  /**
   * The full work-log sheet. Off when the panel already sits inside a modal —
   * stacking a second sheet on top of one is disorienting.
   */
  enableDetailSheet?: boolean;
  /** Owner/manager views also get the day's map; a member reviewing their own
   *  history does not need to be shown their own trail back. */
  showLocation?: boolean;
  /** The selected day's summary card (date, times, status). */
  showDayHeader?: boolean;
  /** "N days worked" beside the month on the rail. */
  showWorkedCount?: boolean;
  /** Rendered under the day's log, for the selected day. */
  footer?: (selectedDate: Date) => React.ReactNode;
  /** Rendered between the calendar and the day's log, e.g. "Allow edit". */
  dayAction?: (selectedDate: Date) => React.ReactNode;
  /** A Day / Month switch; Month is the whole month as a table (and PDF). */
  showMonthView?: boolean;
  /** Section heading; the Day / Month switch sits on its right. */
  heading?: React.ReactNode;
}

/** A day counts as worked once the person checked in and it wasn't rejected. */
const WORKED_STATUSES = new Set(['pending_approval', 'working', 'pending_checkout', 'done']);

export function MemberAttendancePanel({
  memberId,
  memberName,
  accentColor,
  enableDetailSheet = true,
  showLocation = false,
  showDayHeader = true,
  showWorkedCount = false,
  footer,
  dayAction,
  showMonthView = false,
  heading,
}: MemberAttendancePanelProps) {
  const { fetchWorkHistory, fetchCompletedTasksInRange, fetchLeaveInRange } = useWorkStore(useShallow((s) => ({ fetchWorkHistory: s.fetchWorkHistory, fetchCompletedTasksInRange: s.fetchCompletedTasksInRange, fetchLeaveInRange: s.fetchLeaveInRange })));

  const [selectedDate, setSelectedDate] = useState(new Date());
  const [visibleMonth, setVisibleMonth] = useState(() => startOfMonth(new Date()));
  const [workLogs, setWorkLogs] = useState<WorkLog[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailVisible, setDetailVisible] = useState(false);
  const [view, setView] = useState<'day' | 'month'>('day');

  const selectedKey = KEY(selectedDate);

  // The rail scrolls across the whole month, so the whole month loads at once —
  // a narrower range would leave scrolled-to days without a status dot, which
  // reads as "absent" rather than "not loaded".
  const load = useCallback(async () => {
    if (!memberId) return;
    setIsLoading(true);
    setError(null);

    const { start, end } = getMonthRange(visibleMonth);
    const [logsRes, tasksRes, leavesRes] = await Promise.all([
      fetchWorkHistory(memberId, start, end),
      fetchCompletedTasksInRange(memberId, start, end),
      fetchLeaveInRange(memberId, start, end),
    ]);

    if (logsRes.success) {
      setWorkLogs(logsRes.data);
    } else {
      setError(logsRes.error || 'Failed to load attendance.');
      setWorkLogs([]);
    }
    setTasks(tasksRes.success ? tasksRes.data : []);
    setLeaves(leavesRes.success ? leavesRes.data : []);
    setIsLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, visibleMonth]);

  useEffect(() => {
    void load();
  }, [load]);

  // A different member starts from today again rather than on the day that was
  // selected for the previous one.
  useEffect(() => {
    setSelectedDate(new Date());
    setVisibleMonth(startOfMonth(new Date()));
  }, [memberId]);

  const logFor = useCallback(
    (date: Date) => workLogs.find((l) => isSameDay(new Date(l.date), date)) ?? null,
    [workLogs]
  );
  const leaveFor = useCallback(
    (date: Date) => leaves.find((l) => leaveCovers(l, KEY(date))) ?? null,
    [leaves]
  );

  const selectedLog = logFor(selectedDate);
  const selectedLeave = leaveFor(selectedDate);
  const selectedStatus = getDayStatus({ workLog: selectedLog, leave: selectedLeave });

  const logEvents = useWorkLogEvents(selectedLog?.id, selectedLog?.updated_at);
  const timeline = useMemo(
    () =>
      buildDayTimeline({
        day: selectedKey,
        workLog: selectedLog,
        tasks,
        leave: selectedLeave,
        logEvents,
      }),
    [selectedKey, selectedLog, tasks, selectedLeave, logEvents]
  );

  const workedDays = useMemo(
    () => new Set(workLogs.filter((l) => WORKED_STATUSES.has(l.status)).map((l) => l.date)).size,
    [workLogs]
  );

  const dayActions: DayAction[] = [];

  const switchButtons = showMonthView ? (
    <View style={styles.switch}>
      {(['day', 'month'] as const).map((v) => (
        <Pressable
          key={v}
          onPress={() => setView(v)}
          style={[styles.switchBtn, view === v && styles.switchOn]}
          accessibilityRole="tab"
          accessibilityState={{ selected: view === v }}
        >
          <Text style={[styles.switchText, view === v && styles.switchTextOn]}>{v === 'day' ? 'Day' : 'Month'}</Text>
        </Pressable>
      ))}
    </View>
  ) : null;
  const viewSwitch =
    heading || switchButtons ? (
      <View style={styles.headRow}>
        <View style={{ flex: 1 }}>{heading}</View>
        {switchButtons}
      </View>
    ) : null;

  if (view === 'month') {
    return (
      <View>
        {viewSwitch}
        {error ? (
          <View style={styles.errorPad}>
            <InlineError message={error} onRetry={load} compact />
          </View>
        ) : null}
        <MonthAttendanceTable
          personId={memberId}
          personName={memberName ?? 'Attendance'}
          month={visibleMonth}
          onChangeMonth={setVisibleMonth}
          logs={workLogs}
          leaves={leaves}
          loading={isLoading}
        />
        {footer ? footer(selectedDate) : null}
      </View>
    );
  }

  return (
    <View>
      {viewSwitch}
      <DateRail
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        visibleMonth={visibleMonth}
        onChangeMonth={setVisibleMonth}
        getDayStatus={(d) => getDayStatus({ workLog: logFor(d), leave: leaveFor(d) })}
        accentColor={accentColor}
        headerBadge={
          showWorkedCount && !isLoading
            ? `${workedDays} day${workedDays === 1 ? '' : 's'} worked`
            : undefined
        }
      />

      {error ? (
        <View style={styles.errorPad}>
          <InlineError message={error} onRetry={load} compact />
        </View>
      ) : null}

      {/* The day card normally spaces the rail from the log; without it, keep the gap. */}
      {!showDayHeader ? <View style={styles.railGap} /> : null}

      {dayAction ? dayAction(selectedDate) : null}

      {isLoading && workLogs.length === 0 ? (
        <View style={styles.loading}>
          <ActivityIndicator color={T.charcoal} />
          <Text style={styles.loadingText}>Loading attendance…</Text>
        </View>
      ) : (
        <>
          {showDayHeader ? (
            <DayHeaderCard
              date={selectedDate}
              status={selectedStatus}
              checkInTime={selectedLog?.check_in_time}
              checkOutTime={dayHasEnded(selectedLog) ? selectedLog?.check_out_time : null}
              totalHours={dayHasEnded(selectedLog) ? selectedLog?.total_hours : null}
              actions={dayActions}
            />
          ) : null}

          {showLocation ? (
            <MemberLocationSection
              memberId={memberId}
              date={selectedDate}
              accentColor={accentColor}
            />
          ) : null}

          <DayTimeline
            remarks={{ mode: 'review', personId: memberId, personName: memberName }}
            timeline={timeline}
            onPressEvent={(event) => {
              if (
                enableDetailSheet &&
                (event.kind === 'check-in' || event.kind === 'check-out')
              ) {
                setDetailVisible(true);
              }
            }}
          />
        </>
      )}

      {footer ? footer(selectedDate) : null}

      {enableDetailSheet && detailVisible && selectedLog ? (
        <WorkLogDetail
          visible
          workLog={selectedLog}
          tasks={tasks.filter((t) => t.completed_at?.slice(0, 10) === selectedKey)}
          onDismiss={() => setDetailVisible(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  switch: { flexDirection: 'row', backgroundColor: T.soft2, borderRadius: 11, padding: 3, gap: 3 },
  switchBtn: { height: 30, paddingHorizontal: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  switchOn: { backgroundColor: T.card },
  switchText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  switchTextOn: { color: T.ink },
  railGap: {
    height: 14,
  },
  errorPad: {
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  loading: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 28,
  },
  loadingText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: T.mute,
  },
});
