// ============================================================================
// VEBOSSO EMS — Member Home Screen
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { format } from 'date-fns';
import { useCallback, useEffect, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Snackbar, Text } from 'react-native-paper';
import { AddMyTaskModal } from '../../components/AddMyTaskModal';
import { AnimatedPressable } from '../../components/AnimatedPressable';
import { CheckInModal } from '../../components/CheckInModal';
import { CheckOutModal } from '../../components/CheckOutModal';
import { MessageButtons } from '../../components/MessageButtons';
import { FeatureShortcut } from '../../components/FeatureShortcut';
import { VenuesShortcut } from '../../components/VenuesShortcut';
import { VisitPhotosShortcut } from '../../components/VisitPhotos';
import { OrdersShortcut } from '../../components/OrdersList';
import { BugReportButton } from '../../components/BugReportButton';
import { NotificationBell } from '../../components/NotificationBell';
import { PageTransition } from '../../components/PageTransition';
import { TaskCard } from '../../components/TaskCard';
import { WorkStatusCard } from '../../components/WorkStatusCard';
import {
  AppTheme as T,
  AppSpace,
  AppRadius,
} from '../../constants/theme';
import { PendingPhotoMeta } from '../../lib/checkInPhotoMeta';
import { addMyTask } from '../../lib/selfTasks';
import { useAuthStore } from '../../store/authStore';
import { useShallow } from 'zustand/react/shallow';
import { useWorkStore } from '../../store/workStore';
import { TaskStatus, WorkFile } from '../../types/database';
import { MyRemarksCard } from '../../components/MyRemarksCard';

export default function MemberHomeScreen() {
  const { profile } = useAuthStore(useShallow((s) => ({ profile: s.profile })));
  const todayLog = useWorkStore((s) => s.todayLog);
  const todayTasks = useWorkStore((s) => s.todayTasks);
  const isLoadingToday = useWorkStore((s) => s.isLoadingToday);
  const todayError = useWorkStore((s) => s.todayError);
  const fetchTodayLog = useWorkStore((s) => s.fetchTodayLog);
  const fetchTodayTasks = useWorkStore((s) => s.fetchTodayTasks);
  const fetchSettings = useWorkStore((s) => s.fetchSettings);
  const checkIn = useWorkStore((s) => s.checkIn);
  const updateCheckInPlan = useWorkStore((s) => s.updateCheckInPlan);
  const checkOut = useWorkStore((s) => s.checkOut);
  const updateTaskStatus = useWorkStore((s) => s.updateTaskStatus);
  const subscribeToRealtime = useWorkStore((s) => s.subscribeToRealtime);
  const unsubscribeFromRealtime = useWorkStore((s) => s.unsubscribeFromRealtime);

  const [showCheckIn, setShowCheckIn] = useState(false);
  const [showEditPlan, setShowEditPlan] = useState(false);
  const [showCheckOut, setShowCheckOut] = useState(false);
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [editPlanLoading, setEditPlanLoading] = useState(false);
  const [checkOutLoading, setCheckOutLoading] = useState(false);
  const [snackMessage, setSnackMessage] = useState('');
  const [addingTask, setAddingTask] = useState(false);

  /** Add a task for myself (072); it joins the list below. */
  const handleAddTask = async (title: string) => {
    if (!profile) return 'Not signed in';
    const res = await addMyTask(profile.id, profile.full_name, title);
    if (!res.success) return res.error;
    setSnackMessage('Task added — your manager can see it');
    void fetchTodayTasks(profile.id);
    return null;
  };
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!profile?.id) {
      console.warn('Profile not loaded yet');
      return;
    }

    fetchTodayLog(profile.id);
    fetchTodayTasks(profile.id);
    fetchSettings();
    subscribeToRealtime(profile.id, 'member');

    return () => unsubscribeFromRealtime();
  }, [profile?.id, fetchTodayLog, fetchTodayTasks, fetchSettings, subscribeToRealtime, unsubscribeFromRealtime]);

  const onRefresh = async () => {
    if (!profile?.id) return;

    setRefreshing(true);
    try {
      await Promise.all([
        fetchTodayLog(profile.id),
        fetchTodayTasks(profile.id),
      ]);
    } catch (error) {
      if (__DEV__) console.error('Refresh error:', error);
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckIn = useCallback(async (plan: string, photoUris?: string[], files?: WorkFile[], photoMeta?: PendingPhotoMeta[]) => {
    setCheckInLoading(true);
    const result = await checkIn(plan, photoUris, files, photoMeta);
    setCheckInLoading(false);
    if (result.success) {
      setShowCheckIn(false);
      setSnackMessage('Check-in submitted! Waiting for approval.');
    } else {
      setSnackMessage(result.error || 'Failed to check in');
    }
  }, [checkIn]);

  const handleDismissCheckIn = useCallback(() => setShowCheckIn(false), []);
  const handleDismissEditPlan = useCallback(() => setShowEditPlan(false), []);
  const handleDismissCheckOut = useCallback(() => setShowCheckOut(false), []);

  const handleUpdatePlan = useCallback(async (plan: string) => {
    setEditPlanLoading(true);
    const result = await updateCheckInPlan(plan);
    setEditPlanLoading(false);
    if (result.success) {
      setShowEditPlan(false);
      setSnackMessage("Today's plan updated");
    } else {
      setSnackMessage(result.error || 'Failed to update plan');
    }
  }, [updateCheckInPlan]);

  const handleCheckOut = useCallback(async (report: string, photoUris: string[], files?: WorkFile[]) => {
    setCheckOutLoading(true);
    const result = await checkOut(report, photoUris, files);
    setCheckOutLoading(false);
    if (result.success) {
      setShowCheckOut(false);
      setSnackMessage('Day ended! Great work today.');
    } else {
      setSnackMessage(result.error || 'Failed to check out');
    }
  }, [checkOut]);

  const handleStatusChange = async (taskId: string, status: TaskStatus, completionNote?: string) => {
    const result = await updateTaskStatus(taskId, status, completionNote);
    if (result.success) {
      setSnackMessage(status === 'done' ? 'Task completed!' : 'Task updated');
    } else {
      setSnackMessage(result.error || 'Failed to update task.');
    }
  };

  return (
    <>
      <PageTransition>
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.charcoal} />
          }
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.greeting}>
                Hello, {profile?.full_name?.split(' ')[0] || 'there'}
              </Text>
              <Text style={styles.date}>{format(new Date(), 'EEEE, MMMM dd')}</Text>
            </View>
            <View style={styles.headerButtons}>
              <BugReportButton />
              <NotificationBell role="member" />
            </View>
          </View>

          <View style={styles.content}>
            <WorkStatusCard
              todayLog={todayLog}
              todayTasks={todayTasks}
              isLoading={isLoadingToday}
              error={todayError}
              onRetry={() => profile?.id && fetchTodayLog(profile.id)}
              role="member"
              onStartDay={() => setShowCheckIn(true)}
              onEditPlan={() => setShowEditPlan(true)}
              onEndDay={() => setShowCheckOut(true)}
            />
          </View>

          <View style={styles.messageRow}>
            <MessageButtons onMessage={setSnackMessage} />
            <VenuesShortcut role="member" />
            <VisitPhotosShortcut />
            <OrdersShortcut role="member" />
            <FeatureShortcut feature="bills" role="member" />
            <FeatureShortcut feature="accounts" role="member" />
            <FeatureShortcut feature="leads" role="member" />
          </View>

          {/* Remarks from the boss on my check-ins / check-outs (053). */}
          <MyRemarksCard style={{ marginHorizontal: 20, marginTop: 12 }} />

          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Tasks by Boss</Text>
              <AnimatedPressable
                scaleTo={0.94}
                style={styles.addTaskBtn}
                onPress={() => setAddingTask(true)}
                accessibilityRole="button"
                accessibilityLabel="Add my task"
              >
                <Feather name="plus" size={14} color={T.white} />
                <Text style={styles.addTaskText}>Add task</Text>
              </AnimatedPressable>
            </View>
            {todayTasks.length > 0 && (
              <View style={styles.tasksContainer}>
                {todayTasks.map((task, index) => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    onStatusChange={handleStatusChange}
                    isLast={index === todayTasks.length - 1}
                  />
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      </PageTransition>

      <AddMyTaskModal visible={addingTask} onDismiss={() => setAddingTask(false)} onAdd={handleAddTask} />

      {showCheckIn ? (
        <CheckInModal
          visible
          initialPlan={todayLog?.status === 'rejected' ? todayLog.check_in_plan ?? '' : ''}
          onDismiss={handleDismissCheckIn}
          onSubmit={handleCheckIn}
          isLoading={checkInLoading}
        />
      ) : null}
      {showEditPlan ? (
        <CheckInModal
          visible
          mode="edit"
          initialPlan={todayLog?.check_in_plan ?? ''}
          onDismiss={handleDismissEditPlan}
          onSubmit={handleUpdatePlan}
          isLoading={editPlanLoading}
        />
      ) : null}
      {showCheckOut ? (
        <CheckOutModal
          visible
          initialReport={todayLog?.check_out_time && todayLog.rejection_reason ? todayLog.day_report ?? '' : ''}
          onDismiss={handleDismissCheckOut}
          onSubmit={handleCheckOut}
          isLoading={checkOutLoading}
        />
      ) : null}
      <Snackbar
        visible={!!snackMessage}
        onDismiss={() => setSnackMessage('')}
        duration={3000}
        wrapperStyle={{ marginBottom: 90 }}
      >
        {snackMessage}
      </Snackbar>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: T.bg,
  },
  scrollContent: {
    paddingBottom: 110,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: AppSpace.screen,
    paddingTop: Platform.OS === 'ios' ? 60 : 44,
    paddingBottom: 12,
  },
  greeting: {
    fontFamily: 'Inter_700Bold',
    fontSize: 30,
    color: T.ink,
    letterSpacing: -0.9,
  },
  date: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.mute,
    marginTop: 3,
  },
  content: {
    paddingHorizontal: AppSpace.screen,
    marginTop: 8,
  },
  messageRow: {
    paddingHorizontal: AppSpace.screen,
    marginTop: 14,
  },
  sectionContainer: {
    marginTop: AppSpace.xxl,
    paddingHorizontal: AppSpace.screen,
  },
  headerButtons: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  addTaskBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: T.charcoal,
  },
  addTaskText: { fontFamily: 'Inter_700Bold', fontSize: 12.5, color: T.white },
  sectionTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 17,
    color: T.ink,
    letterSpacing: -0.35,
    marginBottom: 10,
  },
  tasksContainer: {
    paddingTop: 2,
    gap: 10,
  },
});
