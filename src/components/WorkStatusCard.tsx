// ============================================================================
// VEBOSSO EMS — Today's Work Status Card
// Shared by Member Home and Manager Dashboard so both roles see the exact
// same check-in, approval, working, sent-back, check-out and done states.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { differenceInMinutes, format } from 'date-fns';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppRadius, AppTheme as T, RoleAccent, appShadow, appSoftShadow } from '../constants/theme';
import { Task, WorkLog } from '../types/database';
import { AnimatedPressable } from './AnimatedPressable';
import { InlineError } from './InlineError';
import { StatusCardSkeleton } from './LoadingSkeleton';
import { SentBackNotice } from './SentBackNotice';

interface WorkStatusCardProps {
  todayLog: WorkLog | null;
  todayTasks: Task[];
  isLoading: boolean;
  error?: string | null;
  onRetry?: () => void;
  role: 'member' | 'manager';
  onStartDay: () => void;
  onEditPlan: () => void;
  onEndDay: () => void;
}

function formatLogTime(timeStr: string | null | undefined): string {
  if (!timeStr) return '--';
  try {
    return format(new Date(timeStr), 'hh:mm a');
  } catch {
    return '--';
  }
}

export function WorkStatusCard({
  todayLog,
  todayTasks,
  isLoading,
  error,
  onRetry,
  role,
  onStartDay,
  onEditPlan,
  onEndDay,
}: WorkStatusCardProps) {
  const [tick, setTick] = useState(0);
  const accent = RoleAccent[role];
  const reviewer = role === 'manager' ? 'The owner' : 'Your manager';

  useEffect(() => {
    if (todayLog?.status !== 'working' || !todayLog.check_in_time || todayLog.check_out_time) return;
    const interval = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(interval);
  }, [todayLog?.status, todayLog?.check_out_time, todayLog?.check_in_time]);

  const elapsed = useMemo(() => {
    if (todayLog?.status !== 'working' || !todayLog.check_in_time) return '';
    const mins = differenceInMinutes(todayLog.check_out_time ? new Date(todayLog.check_out_time) : new Date(), new Date(todayLog.check_in_time));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h.toString().padStart(2, '0')}h ${m.toString().padStart(2, '0')}m`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayLog?.status, todayLog?.check_out_time, todayLog?.check_in_time, tick]);

  if (isLoading) return <StatusCardSkeleton />;

  if (error) {
    return <InlineError message={error} onRetry={onRetry} />;
  }

  const doneCount = todayTasks.filter((t) => t.status === 'done').length;

  const renderPlanSection = () => {
    const canEditPlan = todayLog?.status === 'working' || todayLog?.status === 'pending_approval';
    if (!canEditPlan || !todayLog) return null;

    return (
      <View style={styles.planSection}>
        <View style={styles.planHeader}>
          <Text style={styles.detailLabel}>Today&apos;s Plan</Text>
          <AnimatedPressable
            style={styles.editPlanBtn}
            onPress={onEditPlan}
            accessibilityRole="button"
            accessibilityLabel="Update today's plan"
          >
            <Feather name="edit-2" size={14} color={T.inkSoft} />
            <Text style={styles.editPlanBtnText}>Update</Text>
          </AnimatedPressable>
        </View>
        {todayLog.check_in_plan ? (
          <Text style={styles.planText}>{todayLog.check_in_plan}</Text>
        ) : (
          <Text style={styles.planPlaceholder}>Tap Update to describe what you are working on</Text>
        )}
      </View>
    );
  };

  // Not checked in
  if (!todayLog) {
    return (
      <View style={styles.statusCard}>
        <View style={[styles.statusIconCircle, { backgroundColor: T.amberSoft }]}>
          <Feather name="sun" size={28} color={T.amber} />
        </View>
        <Text style={styles.statusTitle}>
          Good {new Date().getHours() < 12 ? 'morning' : 'afternoon'}!
        </Text>
        <Text style={styles.statusSubtitle}>Ready to start your work day?</Text>
        <AnimatedPressable
          style={styles.primaryBtn}
          onPress={onStartDay}
          accessibilityRole="button"
          accessibilityLabel="Start day"
        >
          <Feather name="play" size={16} color={T.white} />
          <Text style={styles.primaryBtnText}>Start Day</Text>
        </AnimatedPressable>
      </View>
    );
  }

  // Pending approval
  if (todayLog.status === 'pending_approval') {
    return (
      <View style={styles.statusCard}>
        <View style={[styles.statusIconCircle, { backgroundColor: T.amberSoft }]}>
          <Feather name="clock" size={28} color={T.amber} />
        </View>
        <View style={[styles.stateChip, { backgroundColor: T.amberSoft }]}>
          <Text style={[styles.stateChipText, { color: T.amber }]}>Awaiting approval</Text>
        </View>
        <Text style={styles.heroValue}>Check-in sent</Text>
        <Text style={styles.statusSubtitle}>
          {reviewer} is reviewing your plan. You can still end your day if needed.
        </Text>

        <View style={styles.cardDetailsGroup}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Sent at</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_in_time)}</Text>
          </View>
        </View>

        {renderPlanSection()}

        <AnimatedPressable
          style={styles.destructiveBtn}
          onPress={onEndDay}
          accessibilityRole="button"
          accessibilityLabel="End day"
        >
          <Feather name="power" size={16} color={T.coral} />
          <Text style={styles.destructiveBtnText}>End Day</Text>
        </AnimatedPressable>
      </View>
    );
  }

  // Working
  if (todayLog.status === 'working') {
    return (
      <View style={styles.statusCard}>
        <View style={[styles.stateChip, { backgroundColor: accent.soft }]}>
          <View style={[styles.stateDot, { backgroundColor: accent.color }]} />
          <Text style={[styles.stateChipText, { color: accent.color }]}>{todayLog.check_out_time ? 'Revise checkout' : 'Working'}</Text>
        </View>
        <Text style={styles.heroLabel}>{todayLog.check_out_time ? 'Time until first checkout' : 'Elapsed today'}</Text>
        <Text style={styles.heroValue}>{elapsed || '00h 00m'}</Text>

        <View style={styles.cardDetailsGroup}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Started</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_in_time)}</Text>
          </View>
          {todayTasks.length > 0 ? (
            <>
              <View style={styles.detailSeparator} />
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Tasks done</Text>
                <Text style={styles.detailValue}>
                  {doneCount}/{todayTasks.length}
                </Text>
              </View>
            </>
          ) : null}
        </View>

        {todayLog.check_out_time && todayLog.rejection_reason ? (
          <SentBackNotice reason={todayLog.rejection_reason} />
        ) : null}

        {renderPlanSection()}

        <AnimatedPressable
          style={styles.destructiveBtn}
          onPress={onEndDay}
          accessibilityRole="button"
          accessibilityLabel="End day"
        >
          <Feather name="power" size={16} color={T.coral} />
          <Text style={styles.destructiveBtnText}>End Day</Text>
        </AnimatedPressable>
      </View>
    );
  }

  // Sent back for a change
  if (todayLog.status === 'rejected') {
    return (
      <View style={styles.statusCard}>
        <View style={[styles.statusIconCircle, { backgroundColor: T.amberSoft }]}>
          <Feather name="edit-3" size={28} color={T.amber} />
        </View>
        <View style={[styles.stateChip, { backgroundColor: T.amberSoft }]}>
          <Text style={[styles.stateChipText, { color: T.amber }]}>Needs a change</Text>
        </View>
        <Text style={styles.heroValue}>Please update</Text>
        {todayLog.rejection_reason ? (
          <Text style={styles.rejectionReason}>{todayLog.rejection_reason}</Text>
        ) : null}
        <Text style={styles.statusSubtitle}>
          Update your plan and submit another check-in.
        </Text>
        <AnimatedPressable
          style={styles.primaryBtn}
          onPress={onStartDay}
          accessibilityRole="button"
          accessibilityLabel="Re-submit check-in"
        >
          <Feather name="refresh-cw" size={16} color={T.white} />
          <Text style={styles.primaryBtnText}>Re-submit Check-in</Text>
        </AnimatedPressable>
      </View>
    );
  }

  // Pending checkout approval
  if (todayLog.status === 'pending_checkout') {
    return (
      <View style={styles.statusCard}>
        <View style={[styles.statusIconCircle, { backgroundColor: T.amberSoft }]}>
          <Feather name="clock" size={28} color={T.amber} />
        </View>
        <View style={[styles.stateChip, { backgroundColor: T.amberSoft }]}>
          <Text style={[styles.stateChipText, { color: T.amber }]}>Checkout pending</Text>
        </View>
        <Text style={styles.heroValue}>Awaiting review</Text>
        <Text style={styles.statusSubtitle}>
          Your day report is with {role === 'manager' ? 'the owner' : 'your manager'}.
        </Text>

        <View style={styles.cardDetailsGroup}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Check-in</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_in_time)}</Text>
          </View>
          <View style={styles.detailSeparator} />
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Check-out sent</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_out_time)}</Text>
          </View>
        </View>
      </View>
    );
  }

  // Done
  if (todayLog.status === 'done') {
    const formattedHours = todayLog.total_hours
      ? `${Math.floor(todayLog.total_hours)}h ${Math.round((todayLog.total_hours % 1) * 60)}m`
      : '--';
    return (
      <View style={styles.statusCard}>
        <View style={[styles.statusIconCircle, { backgroundColor: T.greenSoft }]}>
          <Feather name="check-circle" size={28} color={T.green} />
        </View>
        <View style={[styles.stateChip, { backgroundColor: T.greenSoft }]}>
          <Text style={[styles.stateChipText, { color: T.green }]}>Day complete</Text>
        </View>
        <Text style={styles.heroLabel}>Hours logged</Text>
        <Text style={styles.heroValue}>{formattedHours}</Text>

        <View style={styles.cardDetailsGroup}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Check-in</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_in_time)}</Text>
          </View>
          <View style={styles.detailSeparator} />
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Check-out</Text>
            <Text style={styles.detailValue}>{formatLogTime(todayLog.check_out_time)}</Text>
          </View>
        </View>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  statusCard: {
    backgroundColor: T.card,
    borderRadius: AppRadius.hero,
    padding: 24,
    alignItems: 'center',
    ...appShadow,
  },
  statusIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  stateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 28,
    borderRadius: AppRadius.pill,
    marginBottom: 10,
  },
  stateDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  stateChipText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    letterSpacing: -0.1,
  },
  statusTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
    color: T.ink,
    letterSpacing: -0.4,
  },
  statusSubtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.inkSoft,
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 8,
  },
  heroLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: T.mute,
    letterSpacing: -0.1,
    textAlign: 'center',
  },
  heroValue: {
    fontFamily: 'Inter_700Bold',
    fontSize: 36,
    color: T.ink,
    letterSpacing: -0.9,
    marginVertical: 2,
    textAlign: 'center',
  },
  cardDetailsGroup: {
    width: '100%',
    backgroundColor: T.soft,
    borderRadius: 16,
    marginTop: 18,
    overflow: 'hidden',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 46,
  },
  detailLabel: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.inkSoft,
  },
  detailValue: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: T.ink,
  },
  detailSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: T.hairline,
    marginHorizontal: 16,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: T.charcoal,
    borderRadius: AppRadius.pill,
    width: '100%',
    height: 52,
    marginTop: 22,
    gap: 8,
    ...appSoftShadow,
  },
  primaryBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
    color: T.white,
    letterSpacing: -0.1,
  },
  destructiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: T.coralSoft,
    borderRadius: AppRadius.pill,
    width: '100%',
    height: 52,
    marginTop: 20,
    gap: 8,
  },
  destructiveBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
    color: T.coral,
    letterSpacing: -0.1,
  },
  rejectionReason: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: T.ink,
    backgroundColor: T.amberSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    marginTop: 10,
    textAlign: 'center',
    overflow: 'hidden',
  },
  planSection: {
    width: '100%',
    marginTop: 16,
    padding: 16,
    backgroundColor: T.soft,
    borderRadius: 16,
  },
  planHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  planText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.ink,
    lineHeight: 20,
  },
  planPlaceholder: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.mute,
    lineHeight: 20,
  },
  editPlanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  editPlanBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: T.inkSoft,
  },
});
