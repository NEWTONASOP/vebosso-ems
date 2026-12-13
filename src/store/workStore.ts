// ============================================================================
// VEBOSSO EMS — Work Store (Zustand)
// ============================================================================
 
// The Supabase client is typed as SupabaseClient<any> to avoid codegen requirement.
// Our own types (WorkLog, Task, etc.) are still enforced at the interface level.

import { endsOnOrAfter, leaveLabel } from '../lib/leaveDates';
import { RealtimeChannel } from '@supabase/supabase-js';
import { format } from 'date-fns';
import { create } from 'zustand';
import { parseSupabaseError } from '../lib/errors';
import { sendPushNotification, sendPushNotificationToRole } from '../lib/notifications';
import { notifyReviewers } from '../lib/selfTasks';
import { supabase } from '../lib/supabase';
import { dayHasEnded } from '../lib/attendanceTimeline';
import { formatWorkLogDateForMessage } from '../lib/workLogDates';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import {
  AnnouncementWithCreator,
  AppSetting,
  BackfillPermission,
  CheckInPhotoMeta,
  LeaveRequest,
  LeaveRequestWithProfile,
  LocationPing,
  MemberLocationWithProfile,
  Profile,
  Task,
  TaskInsert,
  WorkLog,
  WorkFile,
  WorkLogStatus,
  WorkLogWithProfile
} from '../types/database';
import type { StoredWorkFile } from '../lib/employeeRecords';
import type { PendingPhotoMeta } from '../lib/checkInPhotoMeta';

// employeeRecords imports uploadCheckoutPhoto from here, so it is loaded on use.
const storeWorkFiles = async (userId: string, files: WorkFile[]) =>
  (await import('../lib/employeeRecords')).storeWorkFiles(userId, files);
const linkWorkFiles = async (
  userId: string,
  workLogId: string,
  phase: 'check_in' | 'check_out',
  stored: StoredWorkFile[],
) => (await import('../lib/employeeRecords')).linkWorkFiles(userId, workLogId, phase, stored);

interface WorkState {
  // Today's work state
  todayLog: WorkLog | null;
  todayTasks: Task[];
  isLoadingToday: boolean;
  errorToday: string | null;
  /** Alias for errorToday */
  todayError: string | null;

  // Approvals
  pendingApprovals: WorkLogWithProfile[];
  pendingApprovalsCount: number;
  isLoadingApprovals: boolean;
  errorApprovals: string | null;
  /** Alias for errorApprovals */
  approvalsError: string | null;

  // Team data (for owner/manager)
  teamMembers: Profile[];
  isLoadingTeam: boolean;
  errorTeam: string | null;
  /** Alias for errorTeam */
  teamError: string | null;
  /** Map of userId → today's live status snapshot */
  memberLiveStatus: Record<string, {
    status: WorkLogStatus | 'offline' | 'on_leave';
    checkInTime: string | null;
    checkOutTime: string | null;
    checkInPlan: string | null;
    dayReport: string | null;
    pendingTaskCount: number;
    inProgressTaskCount: number;
    doneTaskCount: number;
    activeTasks: { title: string; description: string | null; status: 'pending' | 'in_progress' | 'done' }[];
  }>;

  // Announcements
  announcements: AnnouncementWithCreator[];
  isLoadingAnnouncements: boolean;
  errorAnnouncements: string | null;

  // App settings
  settings: Record<string, string>;
  errorSettings: string | null;

  // Stats
  stats: {
    totalMembers: number;
    activeNow: number;
    onLeaveToday: number;
    pendingApprovals: number;
  };
  statsError: string | null;
  
  // Leave requests state
  leaveRequests: LeaveRequestWithProfile[];
  pendingLeavesCount: number;
  isLoadingLeaves: boolean;
  leavesError: string | null;

  // Backfill permissions state
  backfillPermissions: BackfillPermission[];

  // Realtime channels
  channels: RealtimeChannel[];

  // Actions — Member
  checkIn: (plan: string, photoUris?: string[], files?: WorkFile[], photoMeta?: PendingPhotoMeta[]) => Promise<{ success: boolean; error?: string }>;
  updateCheckInPlan: (plan: string) => Promise<{ success: boolean; error?: string }>;
  checkOut: (report: string, photoUris?: string[], files?: WorkFile[]) => Promise<{ success: boolean; error?: string }>;
  fetchTodayLog: (userId: string) => Promise<{ success: boolean; error?: string }>;
  fetchTodayTasks: (userId: string) => Promise<{ success: boolean; error?: string }>;
  updateTaskStatus: (taskId: string, status: 'pending' | 'in_progress' | 'review' | 'done', completionNote?: string) => Promise<{ success: boolean; error?: string }>;

  // Actions — Owner/Manager
  fetchPendingApprovals: (managerId?: string) => Promise<{ success: boolean; error?: string }>;
  approveCheckIn: (workLogId: string, approverId: string, tasks?: TaskInsert[]) => Promise<{ success: boolean; error?: string }>;
  rejectCheckIn: (workLogId: string, approverId: string, reason: string) => Promise<{ success: boolean; error?: string }>;
  fetchTeamMembers: (managerId?: string) => Promise<{ success: boolean; error?: string }>;
  /** Soft refresh of today's live status for loaded team members (no loading spinner) */
  refreshMemberLiveStatus: () => Promise<{ success: boolean; error?: string }>;
  fetchStats: (managerId?: string) => Promise<{ success: boolean; error?: string }>;
  addTask: (task: TaskInsert) => Promise<{ success: boolean; error?: string }>;
  reassignTask: (taskId: string, newAssigneeId: string, assignerId: string) => Promise<{ success: boolean; error?: string }>;
  /** Change a task's title, description or due date; the assignee is told. */
  updateTask: (
    taskId: string,
    changes: { title: string; description: string | null; due_date: string | null },
  ) => Promise<{ success: boolean; error?: string }>;
  /** Accept finished work: the task is done. */
  approveTask: (taskId: string, reviewerId: string) => Promise<{ success: boolean; error?: string }>;
  /** Send finished work back with a reason; it has to be done again. */
  rejectTask: (taskId: string, reviewerId: string, reason: string) => Promise<{ success: boolean; error?: string }>;
  /** Open a finished task again; the assignee is told. */
  reopenTask: (taskId: string, reviewerId: string) => Promise<{ success: boolean; error?: string }>;

  // Actions — Announcements
  fetchAnnouncements: (role: string, userId: string) => Promise<{ success: boolean; error?: string }>;
  createAnnouncement: (announcement: { title: string; body: string; target_role?: string; target_user_id?: string; created_by: string }) => Promise<{ success: boolean; error?: string }>;
  deleteAnnouncement: (announcementId: string) => Promise<{ success: boolean; error?: string }>;

  // Actions — Settings
  fetchSettings: () => Promise<{ success: boolean; error?: string }>;
  updateSetting: (key: string, value: string) => Promise<{ success: boolean; error?: string }>;

  // Actions — Work History
  fetchWorkHistory: (userId: string, startDate?: string, endDate?: string) => Promise<{ data: WorkLog[], success: boolean; error?: string }>;
  /** Tasks a user completed within a date range, for the attendance timeline. */
  fetchCompletedTasksInRange: (userId: string, startDate: string, endDate: string) => Promise<{ data: Task[], success: boolean; error?: string }>;
  /** Every team member's work log for a single day, for the team day view. */
  fetchTeamDay: (date: string, managerId?: string) => Promise<{ data: WorkLogWithProfile[], success: boolean; error?: string }>;
  /** Leave requests for a user within a date range. */
  fetchLeaveInRange: (userId: string, startDate: string, endDate: string) => Promise<{ data: LeaveRequest[], success: boolean; error?: string }>;

  // Actions — Location
  /** One member's recorded positions for a single day, oldest first. */
  fetchDayLocations: (userId: string, date: string, after?: string) => Promise<{ data: LocationPing[], success: boolean; error?: string }>;
  /** Newest fix for everyone the caller may see, for the live team map. */
  fetchLiveLocations: () => Promise<{ data: MemberLocationWithProfile[], success: boolean; error?: string }>;

  // Actions — Backfill Attendance
  fetchBackfillPermissions: (userId: string) => Promise<{ success: boolean; error?: string }>;
  grantBackfillPermission: (userId: string, date: string, ownerId: string) => Promise<{ success: boolean; error?: string }>;
  submitBackfill: (userId: string, date: string, checkInTime: string, checkInPlan: string, checkOutTime: string, dayReport: string) => Promise<{ success: boolean; error?: string }>;

  // Actions — Leave Requests
  fetchLeaveRequests: (role: string, userId: string) => Promise<{ success: boolean; error?: string }>;
  submitLeaveRequest: (date: string, reason: string, userId: string, endDate?: string | null) => Promise<{ success: boolean; error?: string }>;
  approveLeaveRequest: (leaveId: string, approverId: string) => Promise<{ success: boolean; error?: string }>;
  rejectLeaveRequest: (leaveId: string, approverId: string) => Promise<{ success: boolean; error?: string }>;

  // Realtime
  subscribeToRealtime: (userId: string, role: string, managerId?: string) => void;
  unsubscribeFromRealtime: () => void;

  // General
  reset: () => void;
}

/** Counts team loads, so a slower, older one can't overwrite a newer result. */
let teamFetchSeq = 0;

/**
 * Upload a local/web file URI to a storage bucket. `upsert` must stay false
 * for buckets where the uploader has no UPDATE permission (e.g. documents).
 * Pass `mimeType` for anything that isn't an image (PDF, Word…).
 */
export const uploadCheckoutPhoto = async (
  path: string,
  uri: string,
  ext: string,
  bucket: string = 'checkouts',
  upsert: boolean = true,
  mimeType?: string,
) => {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    {
      // 1. Get binary data using parent window's fetch to support blob: URLs on web
      let arrayBuffer: ArrayBuffer;
      let contentType = 'image/jpeg';

      if (uri.startsWith('data:image')) {
        const base64Data = uri.split(',')[1];
        contentType = uri.split(';')[0].split(':')[1] || 'image/jpeg';
        const binaryString = atob(base64Data);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let j = 0; j < len; j++) {
          bytes[j] = binaryString.charCodeAt(j);
        }
        arrayBuffer = bytes.buffer;
      } else {
        const response = await fetch(uri);
        const blob = await response.blob();
        arrayBuffer = await blob.arrayBuffer();
        contentType = mimeType || blob.type || 'image/jpeg';
      }

      // 2. Upload the bytes with their real type. (A FormData from a hidden
      // iframe used to go first, but supabase-js didn't recognise it and sent
      // it as text/plain, which Storage refuses — every web upload failed once
      // before a retry. The phone-only path below can't read blob: links.)
      const { data, error } = await supabase.storage
        .from(bucket)
        .upload(path, arrayBuffer, { contentType, upsert });

      if (error) throw error;
      return data;
    }
  }

  // Fallback / Native Mobile Path
  let body: ArrayBuffer;
  const extLower = ext.toLowerCase();
  let contentType =
    mimeType ||
    (extLower === 'png' ? 'image/png' : extLower === 'webp' ? 'image/webp' : extLower === 'gif' ? 'image/gif' : 'image/jpeg');

  if (uri.startsWith('data:image')) {
    const base64Data = uri.split(',')[1];
    contentType = uri.split(';')[0].split(':')[1] || contentType;
    const binaryString = atob(base64Data);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let j = 0; j < len; j++) {
      bytes[j] = binaryString.charCodeAt(j);
    }
    body = bytes.buffer;
  } else {
    // Read local file as base64 using expo-file-system and convert to ArrayBuffer
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let j = 0; j < len; j++) {
      bytes[j] = binaryString.charCodeAt(j);
    }
    body = bytes.buffer;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(path, body, {
      contentType,
      upsert,
    });

  if (error) throw error;
  return data;
};

export const useWorkStore = create<WorkState>((set, get) => ({
  // Initial state
  todayLog: null,
  todayTasks: [],
  isLoadingToday: false,
  errorToday: null,
  todayError: null,
  pendingApprovals: [],
  pendingApprovalsCount: 0,
  isLoadingApprovals: false,
  errorApprovals: null,
  approvalsError: null,
  teamMembers: [],
  isLoadingTeam: false,
  errorTeam: null,
  teamError: null,
  memberLiveStatus: {},
  announcements: [],
  isLoadingAnnouncements: false,
  errorAnnouncements: null,
  settings: {},
  errorSettings: null,
  stats: { totalMembers: 0, activeNow: 0, onLeaveToday: 0, pendingApprovals: 0 },
  statsError: null,
  channels: [],

  // Leaves initial state
  leaveRequests: [],
  pendingLeavesCount: 0,
  isLoadingLeaves: false,
  leavesError: null,

  // Backfill permissions initial state
  backfillPermissions: [],

  // ============================================================================
  // MEMBER ACTIONS
  // ============================================================================

  checkIn: async (plan: string, photoUris?: string[], files?: WorkFile[], photoMeta?: PendingPhotoMeta[]) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { success: false, error: 'Not authenticated' };
      if (!photoUris || photoUris.length === 0) {
        return { success: false, error: 'Please take a check-in photo.' };
      }

      const today = format(new Date(), 'yyyy-MM-dd');
      const nowIso = new Date().toISOString();

      // Upload required start-of-day camera photos into the same private bucket as
      // checkout photos — paths are already user-scoped by RLS.
      const uploadedPaths: string[] = [];
      const uploadedMeta: CheckInPhotoMeta[] = [];
      for (let i = 0; i < photoUris.length; i++) {
        const uri = photoUris[i];
        const ext = uri.split('.').pop()?.split('?')[0] || 'jpg';
        const path = `${user.id}/checkin_${Date.now()}_${i}.${ext}`;

        try {
          await uploadCheckoutPhoto(path, uri, ext);
        } catch (uploadError: any) {
          console.error('Failed to upload check-in image:', uploadError);
          throw new Error(
            `Failed to upload photo ${i + 1}: ${uploadError.message || uploadError}`
          );
        }

        uploadedPaths.push(path);
        const m = photoMeta?.[i];
        uploadedMeta.push({
          path,
          taken_at: m?.taken_at ?? nowIso,
          latitude: m?.latitude ?? null,
          longitude: m?.longitude ?? null,
          accuracy: m?.accuracy ?? null,
          mocked: m?.mocked ?? false,
          address: m?.address ?? null,
          from_camera: m?.from_camera ?? true,
        });
      }

      // PDF / Word files go to the documents bucket now; they are listed under
      // the person's Work documents once the log exists.
      const storedFiles = files && files.length > 0 ? await storeWorkFiles(user.id, files) : [];

      // A check-in sent back today is reset and sent again (048) — there can be
      // only one log per day, so adding a new one would fail as a duplicate.
      const { data: existing } = await supabase
        .from('work_logs')
        .select('id, status')
        .eq('user_id', user.id)
        .eq('date', today)
        .maybeSingle();
      if (existing && existing.status !== 'rejected') {
        return { success: false, error: 'You have already checked in today.' };
      }

      const submitWithMeta = (includeMeta: boolean) =>
        existing
          ? supabase
              .rpc('redo_check_in', {
                p_date: today,
                p_plan: plan,
                p_photos: uploadedPaths.length > 0 ? uploadedPaths : null,
                ...(includeMeta ? { p_photo_meta: uploadedMeta } : {}),
              })
              .single()
          : supabase
              .from('work_logs')
              .insert({
                user_id: user.id,
                date: today,
                check_in_time: nowIso,
                check_in_plan: plan,
                check_in_photos: uploadedPaths.length > 0 ? uploadedPaths : null,
                ...(includeMeta ? { check_in_photo_meta: uploadedMeta } : {}),
                status: 'pending_approval' as WorkLogStatus,
              })
              .select()
              .single();

      let { data, error } = await submitWithMeta(true);

      // Cope cleanly if migration 091 hasn't been run yet.
      if (error && /check_in_photo_meta|p_photo_meta|redo_check_in/i.test(error.message || '')) {
        ({ data, error } = await submitWithMeta(false));
      }

      if (error) {
        const msg = error.message || '';
        if (/redo_check_in/.test(msg) && /function|schema cache/i.test(msg)) {
          return { success: false, error: 'Checking in again needs a database update (048). Ask the owner to run it.' };
        }
        return { success: false, error: msg };
      }

      set({ todayLog: data as WorkLog });

      // The check-in itself is done; a hiccup listing the files must not undo it.
      try {
        await linkWorkFiles(user.id, (data as WorkLog).id, 'check_in', storedFiles);
      } catch (linkErr) {
        if (__DEV__) console.warn('Failed to list check-in files:', linkErr);
      }

      // Location tracking runs only between check-in and check-out. A failure
      // here must not fail the check-in itself — the gate already made sure the
      // permissions exist, and tracking retries on the next app foreground.
      try {
        const { startLocationTracking, pushCurrentLocation } = await import('../lib/locationTracking');
        const session = {
          userId: user.id,
          workLogId: (data as WorkLog).id,
          date: today,
          startedAt: (data as WorkLog).check_in_time,
        };
        const started = await startLocationTracking(session);
        if (started) void pushCurrentLocation(session);
      } catch (locErr) {
        if (__DEV__) console.warn('Failed to start location tracking:', locErr);
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, manager_id')
        .eq('id', user.id)
        .single();

      if (profile?.manager_id) {
        sendPushNotification(
          profile.manager_id,
          'Check-in Request',
          `${profile.full_name} has checked in and is waiting for approval`,
          { type: 'check_in_request', work_log_id: data.id }
        );
      }

      // Notify all owners server-side — Edge Function resolves owner list using
      // service_role key, bypassing RLS (member cannot query other profiles).
      sendPushNotificationToRole(
        'owner',
        'Check-in Request',
        `${profile?.full_name} has checked in and is waiting for approval`,
        { type: 'check_in_request', work_log_id: data.id },
        [user.id, profile?.manager_id].filter(Boolean) as string[]
      );

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to check in.' };
    }
  },

  updateCheckInPlan: async (plan: string) => {
    try {
      const todayLog = get().todayLog;
      if (!todayLog) {
        return { success: false, error: 'No active work log found' };
      }

      const editableStatuses: WorkLogStatus[] = ['working', 'pending_approval'];
      if (!editableStatuses.includes(todayLog.status)) {
        return { success: false, error: 'Plan can only be updated while working or awaiting approval' };
      }

      const sanitizedPlan = plan.trim().slice(0, 2000);
      if (!sanitizedPlan) {
        return { success: false, error: 'Plan cannot be empty' };
      }

      const { data, error } = await supabase
        .from('work_logs')
        .update({ check_in_plan: sanitizedPlan })
        .eq('id', todayLog.id)
        .select()
        .single();

      if (error) return { success: false, error: error.message };

      set({ todayLog: data as WorkLog });

      // Send notifications to manager/owner when check-in plan is updated
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name, manager_id')
          .eq('id', todayLog.user_id)
          .single();

        if (profile) {
          const title = 'Plan Updated 📝';
          const body = `${profile.full_name} has updated their check-in plan for today`;

          if (profile.manager_id) {
            sendPushNotification(
              profile.manager_id,
              title,
              body,
              { type: 'check_in_request', work_log_id: todayLog.id }
            );
          }

          sendPushNotificationToRole(
            'owner',
            title,
            body,
            { type: 'check_in_request', work_log_id: todayLog.id },
            [todayLog.user_id, profile.manager_id].filter(Boolean) as string[]
          );
        }
      } catch (notifErr) {
        if (__DEV__) console.warn('Failed to send plan update notifications:', notifErr);
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to update plan.' };
    }
  },

  checkOut: async (report: string, photoUris?: string[], files?: WorkFile[]) => {
    try {
      const todayLog = get().todayLog;
      if (!todayLog) return { success: false, error: 'No active check-in found' };

      const settings = get().settings;
      const requireCheckoutApproval = settings['require_checkout_approval'] === 'true';
      // If the check-in was never approved, the manager must reconcile the whole
      // day at checkout — so force review regardless of the checkout-approval setting.
      const wasPendingApproval = todayLog.status === 'pending_approval';
      const needsReview = requireCheckoutApproval || wasPendingApproval;
      const newStatus: WorkLogStatus = needsReview ? 'pending_checkout' : 'done';

      // 1. Upload checkout photos to Supabase Storage if any
      const uploadedPaths: string[] = [];
      if (photoUris && photoUris.length > 0) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return { success: false, error: 'Authentication required' };

        for (let i = 0; i < photoUris.length; i++) {
          const uri = photoUris[i];
          const ext = uri.split('.').pop()?.split('?')[0] || 'jpg';
          const path = `${user.id}/${Date.now()}_${i}.${ext}`;

          try {
            await uploadCheckoutPhoto(path, uri, ext);
          } catch (uploadError: any) {
            console.error('Failed to upload image:', uploadError);
            throw new Error(`Failed to upload photo ${i + 1}: ${uploadError.message || uploadError}`);
          }

          uploadedPaths.push(path);
        }
      }

      // 1b. PDF / Word files into the documents bucket (listed under Work below).
      let storedFiles: StoredWorkFile[] = [];
      if (files && files.length > 0) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return { success: false, error: 'Authentication required' };
        storedFiles = await storeWorkFiles(user.id, files);
      }

      // 2. Save log update to DB
      const { data, error } = await supabase
        .from('work_logs')
        .update({
          check_out_time: todayLog.check_out_time ?? new Date().toISOString(),
          day_report: report,
          status: newStatus,
          check_out_photos: uploadedPaths.length > 0 ? uploadedPaths : null,
        })
        .eq('id', todayLog.id)
        .select()
        .single();

      if (error) return { success: false, error: error.message };

      set({ todayLog: data as WorkLog });

      try {
        await linkWorkFiles(todayLog.user_id, todayLog.id, 'check_out', storedFiles);
      } catch (linkErr) {
        if (__DEV__) console.warn('Failed to list check-out files:', linkErr);
      }

      // The day is over: stop the background task, flush anything the device
      // could not upload, and drop the live marker to "last seen".
      try {
        const { stopLocationTracking } = await import('../lib/locationTracking');
        await stopLocationTracking();
      } catch (locErr) {
        if (__DEV__) console.warn('Failed to stop location tracking:', locErr);
      }

      // Always notify manager and owners on checkout — message differs based on whether approval is needed
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name, manager_id')
          .eq('id', todayLog.user_id)
          .single();

        if (profile) {
          const title = needsReview ? 'Checkout Request' : 'Checked Out';
          const body = wasPendingApproval
            ? `${profile.full_name} ended the day — check-in was still pending approval`
            : requireCheckoutApproval
              ? `${profile.full_name} has checked out and is waiting for approval`
              : `${profile.full_name} has checked out for the day`;
          const notifType = needsReview ? 'checkout_request' : 'checkout_done';

          if (profile.manager_id) {
            sendPushNotification(
              profile.manager_id,
              title,
              body,
              { type: notifType, work_log_id: data.id }
            );
          }

          // Notify all owners server-side — Edge Function resolves owner list using
          // service_role key, bypassing RLS.
          sendPushNotificationToRole(
            'owner',
            title,
            body,
            { type: notifType, work_log_id: data.id },
            [todayLog.user_id, profile.manager_id].filter(Boolean) as string[]
          );
        }
      } catch (notifErr) {
        if (__DEV__) console.warn('Failed to send checkout notifications:', notifErr);
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to check out.' };
    }
  },

  fetchTodayLog: async (userId: string) => {
    try {
      set({ isLoadingToday: true, errorToday: null, todayError: null });
      const today = format(new Date(), 'yyyy-MM-dd');

      const { data, error } = await supabase
        .from('work_logs')
        .select('*')
        .eq('user_id', userId)
        .eq('date', today)
        // No row yet today is normal; maybeSingle returns null instead of a 406.
        .maybeSingle();

      if (error) {
        set({ errorToday: error.message, todayError: error.message, isLoadingToday: false });
        return { success: false, error: error.message };
      }

      const log = data ? (data as unknown as WorkLog) : null;
      set({ todayLog: log, isLoadingToday: false });

      // The OS drops the background task when the app is force-stopped, so an
      // open day has to re-arm it; a closed day makes sure nothing is still
      // running (e.g. the member checked out on another device).
      try {
        const openDay = !!log && !log.check_out_time && log.status !== 'done';
        const { resumeTrackingIfCheckedIn, stopLocationTracking, isTrackingRunning } =
          await import('../lib/locationTracking');

        if (openDay && log) {
          await resumeTrackingIfCheckedIn({
            userId,
            workLogId: log.id,
            date: today,
            startedAt: log.check_in_time,
          });
        } else if (await isTrackingRunning()) {
          await stopLocationTracking();
        }
      } catch (locErr) {
        if (__DEV__) console.warn('Failed to reconcile location tracking:', locErr);
      }

      return { success: true };
    } catch (err: any) {
      set({ errorToday: err.message, todayError: err.message, isLoadingToday: false });
      return { success: false, error: err.message };
    }
  },

  fetchTodayTasks: async (userId: string) => {
    try {
      // Tasks have no due date any more: show everything still open, plus
      // what was finished today (local midnight, sent as an absolute time).
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from('tasks')
        .select(`
          *,
          assignee:profiles!tasks_assigned_to_fkey(id, full_name, employee_id, avatar_url, role),
          assigned_by_profile:profiles!tasks_assigned_by_fkey(id, full_name, employee_id, avatar_url, role)
        `)
        .eq('assigned_to', userId)
        .or(`status.neq.done,completed_at.gte.${startOfToday.toISOString()}`)
        .order('created_at', { ascending: false });

      if (error) return { success: false, error: error.message };

      set({ todayTasks: (data as Task[]) || [] });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  updateTaskStatus: async (taskId: string, status, completionNote?: string) => {
    try {
      // Finishing a task sends it for review; the person who gave it closes it.
      const finishing = status === 'done';
      const updateData: any = { status: finishing ? 'review' : status };

      // Finishing also saves the note and timestamp
      if (finishing) {
        updateData.completion_note = completionNote || null;
        updateData.completed_at = new Date().toISOString();
      }

      const { error } = await supabase
        .from('tasks')
        .update(updateData)
        .eq('id', taskId);

      if (error) return { success: false, error: error.message };

      // Tell whoever gave the task that it is ready to review
      if (finishing) {
        try {
          const { data: task } = await supabase
            .from('tasks')
            .select('assigned_by, assigned_to, self_added, title, profiles!tasks_assigned_to_fkey(full_name)')
            .eq('id', taskId)
            .single();

          if (task?.self_added) {
            // Their own task: the reviewers are their manager and the owner, not themselves.
            const assigneeName = (task as any).profiles?.full_name || 'A team member';
            void notifyReviewers(
              task.assigned_to,
              'Task Ready to Review 🔎',
              `${assigneeName} finished: "${task.title}". Approve it or send it back.`,
              { type: 'task_completed', task_id: taskId },
            );
          } else if (task?.assigned_by) {
            const assigneeName = (task as any).profiles?.full_name || 'A team member';
            sendPushNotification(
              task.assigned_by,
              'Task Ready to Review 🔎',
              `${assigneeName} finished: "${task.title}". Approve it or send it back.`,
              { type: 'task_completed', task_id: taskId }
            );
          }
        } catch (notifErr) {
          if (__DEV__) console.warn('Failed to send task completion notification:', notifErr);
        }
      }

      set((state) => ({
        todayTasks: state.todayTasks.map((t) =>
          t.id === taskId ? { ...t, ...updateData } : t
        ),
      }));
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  // ============================================================================
  // OWNER/MANAGER ACTIONS
  // ============================================================================

  fetchPendingApprovals: async (managerId?: string) => {
    try {
      set({ isLoadingApprovals: true, errorApprovals: null });

      let query = supabase
        .from('work_logs')
        .select(`
          *,
          profiles!work_logs_user_id_fkey (full_name, employee_id, avatar_url, department, role)
        `)
        .in('status', ['pending_approval', 'pending_checkout'])
        .order('check_in_time', { ascending: false });

      if (managerId) {
        const { data: teamIds } = await supabase
          .from('profiles')
          .select('id')
          .eq('manager_id', managerId);

        if (teamIds && teamIds.length > 0) {
          query = query.in('user_id', teamIds.map((t) => t.id));
        } else {
          set({ pendingApprovals: [], pendingApprovalsCount: 0, isLoadingApprovals: false });
          return { success: true };
        }
      }

      const { data, error } = await query;

      if (error) {
        set({ errorApprovals: error.message, approvalsError: error.message, isLoadingApprovals: false });
        return { success: false, error: error.message };
      }

      const approvals = (data || []) as unknown as WorkLogWithProfile[];
      set({
        pendingApprovals: approvals,
        pendingApprovalsCount: approvals.length,
        isLoadingApprovals: false,
        approvalsError: null,
        errorApprovals: null,
      });
      return { success: true };
    } catch (err: any) {
      set({ errorApprovals: err.message, approvalsError: err.message, isLoadingApprovals: false });
      return { success: false, error: err.message };
    }
  },

  approveCheckIn: async (workLogId: string, approverId: string, tasks?: TaskInsert[]) => {
    try {
      let workLogMeta = get().pendingApprovals.find((w) => w.id === workLogId);
      if (!workLogMeta) {
        const { data: wl, error: fetchErr } = await supabase
          .from('work_logs')
          .select('status, date, user_id')
          .eq('id', workLogId)
          .single();

        if (fetchErr || !wl) {
          return { success: false, error: fetchErr?.message || 'Work log not found' };
        }

        workLogMeta = wl as WorkLogWithProfile;
      }

      const isCheckout = workLogMeta.status === 'pending_checkout';

      const updateData = isCheckout
        ? {
            check_out_approved: true,
            check_out_approved_by: approverId,
            status: 'done' as WorkLogStatus,
          }
        : {
            check_in_approved: true,
            check_in_approved_by: approverId,
            check_in_approved_at: new Date().toISOString(),
            status: 'working' as WorkLogStatus,
          };

      const { data, error } = await supabase
        .from('work_logs')
        .update(updateData)
        .eq('id', workLogId)
        .select('user_id')
        .single();

      if (error) return { success: false, error: error.message };

      if (!isCheckout && tasks && tasks.length > 0) {
        await supabase.from('tasks').insert(tasks.map((t) => ({ ...t, work_log_id: workLogId })));
      }

      if (data) {
        const dateWhen = formatWorkLogDateForMessage(workLogMeta.date);

        if (isCheckout) {
          sendPushNotification(
            data.user_id,
            'Checkout Approved! 🎉',
            dateWhen
              ? `Your checkout for ${dateWhen} has been approved. Great work!`
              : 'Your checkout and day report have been approved. Great work!',
            { type: 'check_out_approved', work_log_id: workLogId }
          );
        } else {
          sendPushNotification(
            data.user_id,
            'Check-in Approved! ✅',
            dateWhen
              ? `Your check-in for ${dateWhen} has been approved.`
              : 'Your check-in has been approved. Have a productive day!',
            { type: 'check_in_approved', work_log_id: workLogId }
          );
        }
      }

      await get().fetchPendingApprovals();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  rejectCheckIn: async (workLogId: string, approverId: string, reason: string) => {
    try {
      let workLogMeta = get().pendingApprovals.find((w) => w.id === workLogId);
      if (!workLogMeta) {
        const { data: wl, error: fetchErr } = await supabase
          .from('work_logs')
          .select('status, date, user_id')
          .eq('id', workLogId)
          .single();

        if (fetchErr || !wl) {
          return { success: false, error: fetchErr?.message || 'Work log not found' };
        }

        workLogMeta = wl as WorkLogWithProfile;
      }

      const isCheckout = workLogMeta.status === 'pending_checkout';

      const updateData = isCheckout
        ? {
            status: 'working' as WorkLogStatus,
            rejection_reason: reason,
            check_out_approved_by: approverId,
          }
        : {
            status: 'rejected' as WorkLogStatus,
            rejection_reason: reason,
            check_in_approved_by: approverId,
            check_in_approved_at: new Date().toISOString(),
          };

      const { data, error } = await supabase
        .from('work_logs')
        .update(updateData)
        .eq('id', workLogId)
        .select('user_id')
        .single();

      if (error) return { success: false, error: error.message };

      if (data) {
        const dateWhen = formatWorkLogDateForMessage(workLogMeta.date);

        if (isCheckout) {
          sendPushNotification(
            data.user_id,
            'Checkout needs a change',
            dateWhen
              ? `Your checkout for ${dateWhen} needs a change: ${reason}. Please update your report and check out again.`
              : `Your checkout needs a change: ${reason}. Please update your report and check out again.`,
            { type: 'check_out_rejected', work_log_id: workLogId }
          );
        } else {
          sendPushNotification(
            data.user_id,
            'Check-in needs a change',
            dateWhen
              ? `Your check-in for ${dateWhen} needs a change: ${reason}`
              : `Your check-in needs a change: ${reason}`,
            { type: 'check_in_rejected', work_log_id: workLogId }
          );
        }
      }

      await get().fetchPendingApprovals();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  fetchTeamMembers: async (managerId?: string) => {
    // Several screens load the team at once; only the newest call may write.
    const seq = ++teamFetchSeq;
    try {
      set({ isLoadingTeam: true, errorTeam: null, teamError: null });

      const load = () => {
        let query = supabase
          .from('profiles')
          .select('*')
          .neq('role', 'owner')
          .order('full_name');
        if (managerId) {
          // Managers see everyone assigned to them (including deactivated members) normally.
          query = query.eq('manager_id', managerId);
        } else {
          query = query.eq('is_active', true);
        }
        return query;
      };

      let { data, error } = await load();

      // On a fresh page load the first read can come back empty without an
      // error (the sign-in isn't fully attached yet), and nothing asked again,
      // so the team stayed blank until a reload. Ask once more before
      // believing there is nobody.
      if (!error && (data?.length ?? 0) === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        ({ data, error } = await load());
      }

      if (seq !== teamFetchSeq) return { success: true };

      if (error) {
        set({ errorTeam: error.message, teamError: error.message, isLoadingTeam: false });
        return { success: false, error: error.message };
      }

      const members = (data as Profile[]) || [];
      set({ teamMembers: members });

      const liveResult = await get().refreshMemberLiveStatus();
      set({ isLoadingTeam: false, errorTeam: null, teamError: null });
      return liveResult.success ? { success: true } : liveResult;
    } catch (err: any) {
      set({ errorTeam: err.message, teamError: err.message, isLoadingTeam: false });
      return { success: false, error: err.message };
    }
  },

  refreshMemberLiveStatus: async () => {
    try {
      const members = get().teamMembers;
      if (members.length === 0) {
        set({ memberLiveStatus: {} });
        return { success: true };
      }

      const today = format(new Date(), 'yyyy-MM-dd');
      const memberIds = members.map((m) => m.id);

      const [logsRes, openTasksRes, todayDoneTasksRes, leavesRes] = await Promise.all([
        supabase
          .from('work_logs')
          .select('user_id, status, check_in_time, check_out_time, check_in_plan, day_report')
          .eq('date', today)
          .in('user_id', memberIds),
        supabase
          .from('tasks')
          .select('assigned_to, status, title, description')
          .in('assigned_to', memberIds)
          .in('status', ['pending', 'in_progress'])
          .order('updated_at', { ascending: false }),
        supabase
          .from('tasks')
          .select('assigned_to, status, title, description')
          .in('assigned_to', memberIds)
          .eq('status', 'done')
          .gte('completed_at', `${today}T00:00:00`)
          .lte('completed_at', `${today}T23:59:59`)
          .order('completed_at', { ascending: false }),
        supabase
          .from('leave_requests')
          .select('user_id')
          .lte('date', today)
          .or(endsOnOrAfter(today))
          .eq('status', 'approved')
          .in('user_id', memberIds),
      ]);

      const logMap: Record<string, any> = {};
      for (const log of (logsRes.data || [])) logMap[log.user_id] = log;

      type TaskSnap = { title: string; description: string | null; status: 'pending' | 'in_progress' | 'done' };
      const taskMap: Record<string, {
        pending: number;
        inProgress: number;
        done: number;
        active: TaskSnap[];
      }> = {};

      const ensureBucket = (userId: string) => {
        if (!taskMap[userId]) {
          taskMap[userId] = { pending: 0, inProgress: 0, done: 0, active: [] };
        }
        return taskMap[userId];
      };

      for (const task of (openTasksRes.data || []) as { assigned_to: string; status: string; title: string; description: string | null }[]) {
        const bucket = ensureBucket(task.assigned_to);
        if (task.status === 'pending') bucket.pending += 1;
        else if (task.status === 'in_progress') bucket.inProgress += 1;

        if (bucket.active.length < 3) {
          bucket.active.push({
            title: task.title,
            description: task.description || null,
            status: task.status as 'pending' | 'in_progress',
          });
        }
      }

      for (const task of (todayDoneTasksRes.data || []) as { assigned_to: string; title: string; description: string | null }[]) {
        const bucket = ensureBucket(task.assigned_to);
        bucket.done += 1;
        if (bucket.active.length < 3) {
          bucket.active.push({
            title: task.title,
            description: task.description || null,
            status: 'done'
          });
        }
      }

      const onLeaveSet = new Set((leavesRes.data || []).map((l: any) => l.user_id));

      const liveStatus: Record<string, any> = {};
      for (const m of members) {
        const log = logMap[m.id];
        const tasks = taskMap[m.id];
        liveStatus[m.id] = {
          status: onLeaveSet.has(m.id) ? 'on_leave' : (log?.status ?? 'offline'),
          checkInTime: log?.check_in_time ?? null,
          checkOutTime: dayHasEnded(log) ? log?.check_out_time ?? null : null,
          checkInPlan: log?.check_in_plan ?? null,
          dayReport: log?.day_report ?? null,
          pendingTaskCount: tasks?.pending ?? 0,
          inProgressTaskCount: tasks?.inProgress ?? 0,
          doneTaskCount: tasks?.done ?? 0,
          activeTasks: tasks?.active ?? [],
        };
      }

      // The 15 s poll mostly finds nothing new; a fresh object anyway re-drew
      // every screen and open sheet watching it (scrolling stuttered).
      if (JSON.stringify(liveStatus) !== JSON.stringify(get().memberLiveStatus)) {
        set({ memberLiveStatus: liveStatus });
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  fetchStats: async (managerId?: string) => {
    try {
      const today = format(new Date(), 'yyyy-MM-dd');
      let memberFilter: string[] | null = null;
      if (managerId) {
        const { data: team } = await supabase.from('profiles').select('id').eq('manager_id', managerId);
        memberFilter = team?.map((t) => t.id) || [];
      }

      const getCount = async (table: string, filterBy: string | null = null) => {
        let q = supabase.from(table).select('id', { count: 'exact', head: true });
        if (memberFilter) q = q.in('user_id', memberFilter);
        return await q;
      };

      // Four independent counts, asked for together.
      const [{ count: totalMembers }, { count: activeNow }, { count: onLeaveToday }, { count: pendingApprovals }] = await Promise.all([
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('is_active', true).neq('role', 'owner'),
        supabase.from('work_logs').select('id', { count: 'exact', head: true }).eq('date', today).in('status', ['working', 'pending_approval']),
        supabase.from('leave_requests').select('id', { count: 'exact', head: true }).lte('date', today).or(endsOnOrAfter(today)).eq('status', 'approved'),
        supabase.from('work_logs').select('id', { count: 'exact', head: true }).eq('status', 'pending_approval'),
      ]);

      set({
        stats: {
          totalMembers: totalMembers || 0,
          activeNow: activeNow || 0,
          onLeaveToday: onLeaveToday || 0,
          pendingApprovals: pendingApprovals || 0,
        },
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  addTask: async (task: TaskInsert) => {
    try {
      const { error } = await supabase.from('tasks').insert(task);
      if (error) return { success: false, error: error.message };

      sendPushNotification(task.assigned_to, 'New Task Assigned 📋', task.title, { type: 'task_assigned', task_title: task.title });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  reassignTask: async (taskId: string, newAssigneeId: string, assignerId: string) => {
    try {
      // Fetch the task and new assignee details
      const { data: task, error: taskError } = await supabase
        .from('tasks')
        .select('title, assigned_to')
        .eq('id', taskId)
        .single();

      if (taskError) return { success: false, error: taskError.message };

      const { data: newAssignee, error: assigneeError } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', newAssigneeId)
        .single();

      if (assigneeError) return { success: false, error: assigneeError.message };

      // Update the task
      const { error: updateError } = await supabase
        .from('tasks')
        .update({ assigned_to: newAssigneeId })
        .eq('id', taskId);

      if (updateError) return { success: false, error: updateError.message };

      // Send notification to new assignee
      sendPushNotification(
        newAssigneeId,
        'Task Reassigned to You 📋',
        task.title,
        { type: 'task_reassigned', task_id: taskId }
      );

      // Optionally notify the previous assignee
      if (task.assigned_to && task.assigned_to !== newAssigneeId) {
        sendPushNotification(
          task.assigned_to,
          'Task Reassigned',
          `"${task.title}" has been reassigned to ${newAssignee.full_name}`,
          { type: 'task_unassigned', task_id: taskId }
        );
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  updateTask: async (taskId, changes) => {
    try {
      const title = changes.title.trim();
      if (!title) return { success: false, error: 'Write the task' };

      const { data: task, error } = await supabase
        .from('tasks')
        .update({
          title: title.slice(0, 2000),
          description: changes.description?.trim() || null,
          due_date: changes.due_date || null,
        })
        .eq('id', taskId)
        .select('assigned_to, title')
        .single();

      if (error) return { success: false, error: error.message };

      sendPushNotification(task.assigned_to, 'Task Updated ✏️', task.title, {
        type: 'task_updated',
        task_id: taskId,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  approveTask: async (taskId, reviewerId) => {
    try {
      const now = new Date().toISOString();
      const { data: task, error } = await supabase
        .from('tasks')
        .update({
          status: 'done',
          reviewed_by: reviewerId,
          reviewed_at: now,
          rejection_reason: null,
          completed_at: now,
        })
        .eq('id', taskId)
        .select('assigned_to, title')
        .single();

      if (error) return { success: false, error: error.message };

      sendPushNotification(task.assigned_to, 'Task Approved ✅', task.title, {
        type: 'task_approved',
        task_id: taskId,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  rejectTask: async (taskId, reviewerId, reason) => {
    try {
      const why = reason.trim();
      if (!why) return { success: false, error: 'Write what needs to change' };

      const { data: task, error } = await supabase
        .from('tasks')
        .update({
          status: 'pending',
          reviewed_by: reviewerId,
          reviewed_at: new Date().toISOString(),
          rejection_reason: why.slice(0, 1000),
          completed_at: null,
        })
        .eq('id', taskId)
        .select('assigned_to, title')
        .single();

      if (error) return { success: false, error: error.message };

      sendPushNotification(
        task.assigned_to,
        'Task needs a change',
        `"${task.title}" — please change: ${why.slice(0, 120)}`,
        { type: 'task_rejected', task_id: taskId },
      );
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  reopenTask: async (taskId, reviewerId) => {
    try {
      const { data: task, error } = await supabase
        .from('tasks')
        .update({
          status: 'pending',
          completed_at: null,
          rejection_reason: null,
          reviewed_by: reviewerId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', taskId)
        .select('assigned_to, title')
        .single();

      if (error) return { success: false, error: error.message };

      sendPushNotification(task.assigned_to, 'Task opened again', `"${task.title}" is open again.`, {
        type: 'task_reopened',
        task_id: taskId,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  // ============================================================================
  // ANNOUNCEMENTS
  // ============================================================================

  fetchAnnouncements: async (role: string, userId: string) => {
    try {
      set({ isLoadingAnnouncements: true, errorAnnouncements: null });
      const { data, error } = await supabase
        .from('announcements')
        .select('*, creator:profiles!announcements_created_by_fkey (full_name, role)')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        set({ errorAnnouncements: error.message, isLoadingAnnouncements: false });
        return { success: false, error: error.message };
      }

      set({ announcements: (data || []) as unknown as AnnouncementWithCreator[], isLoadingAnnouncements: false });
      return { success: true };
    } catch (err: any) {
      set({ errorAnnouncements: err.message, isLoadingAnnouncements: false });
      return { success: false, error: err.message };
    }
  },

  createAnnouncement: async (announcement) => {
    try {
      const { error } = await supabase.from('announcements').insert(announcement);
      if (error) return { success: false, error: error.message };

      // Dispatch notifications to the target audience asynchronously
      try {
        const { target_role, target_user_id, title, body, created_by } = announcement;
        
        let query = supabase
          .from('profiles')
          .select('id')
          .eq('is_active', true)
          .neq('id', created_by); // always exclude the creator
          
        if (target_user_id) {
          query = query.eq('id', target_user_id);
        } else if (target_role) {
          query = query.eq('role', target_role);
        }
        
        const { data: users } = await query;
        await Promise.all(
          (users || []).map((u) =>
            sendPushNotification(
              u.id,
              `New Announcement: ${title}`,
              body,
              { type: 'announcement' }
            )
          )
        );
      } catch (notifErr) {
        if (__DEV__) console.warn('Failed to send announcement notifications:', notifErr);
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  deleteAnnouncement: async (announcementId: string) => {
    try {
      const { error } = await supabase
        .from('announcements')
        .delete()
        .eq('id', announcementId);

      if (error) return { success: false, error: error.message };
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to delete announcement' };
    }
  },

  // ============================================================================
  // SETTINGS
  // ============================================================================

  fetchSettings: async () => {
    try {
      const { data, error } = await supabase.from('app_settings').select('*');
      if (error) return { success: false, error: error.message };

      const settingsMap: Record<string, string> = {};
      (data || []).forEach((s: AppSetting) => settingsMap[s.key] = s.value);
      set({ settings: settingsMap });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  updateSetting: async (key: string, value: string) => {
    try {
      const { error } = await supabase.from('app_settings').update({ value }).eq('key', key);
      if (error) return { success: false, error: error.message };
      set((state) => ({ settings: { ...state.settings, [key]: value } }));
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  // ============================================================================
  // WORK HISTORY
  // ============================================================================

  fetchWorkHistory: async (userId: string, startDate?: string, endDate?: string) => {
    try {
      let query = supabase.from('work_logs').select('*').eq('user_id', userId).order('date', { ascending: false });
      if (startDate) query = query.gte('date', startDate);
      if (endDate) query = query.lte('date', endDate);

      const { data, error } = await query;
      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as WorkLog[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  fetchCompletedTasksInRange: async (userId: string, startDate: string, endDate: string) => {
    try {
      // completed_at is a timestamp, so the upper bound must cover the whole end day.
      const { data, error } = await supabase
        .from('tasks')
        .select('*')
        .eq('assigned_to', userId)
        .eq('status', 'done')
        .not('completed_at', 'is', null)
        .gte('completed_at', `${startDate}T00:00:00`)
        .lte('completed_at', `${endDate}T23:59:59`)
        .order('completed_at', { ascending: true });

      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as Task[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  fetchLeaveInRange: async (userId: string, startDate: string, endDate: string) => {
    try {
      const { data, error } = await supabase
        .from('leave_requests')
        .select('*')
        .eq('user_id', userId)
        .lte('date', endDate)
        .or(endsOnOrAfter(startDate));

      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as LeaveRequest[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  fetchDayLocations: async (userId: string, date: string, after?: string) => {
    try {
      let query = supabase
        .from('location_pings')
        .select('*')
        .eq('user_id', userId)
        .eq('date', date);
      // Refreshing a day already on screen: only what was recorded since.
      if (after) query = query.gt('recorded_at', after);
      const { data, error } = await query.order('recorded_at', { ascending: true });

      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as LocationPing[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  fetchLiveLocations: async () => {
    try {
      // RLS already narrows this to the caller's team, so no filter is needed
      // here — a manager asking for "everyone" gets their own reports.
      const { data, error } = await supabase
        .from('member_locations')
        .select(`
          *,
          profiles!member_locations_user_id_fkey(full_name, employee_id, role, department)
        `)
        .order('recorded_at', { ascending: false });

      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as MemberLocationWithProfile[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  fetchTeamDay: async (date: string, managerId?: string) => {
    try {
      let query = supabase
        .from('work_logs')
        .select(`
          *,
          profiles!work_logs_user_id_fkey(full_name, employee_id, avatar_url, department, role)
        `)
        .eq('date', date);

      // A manager only sees their own reports; an owner sees everyone.
      if (managerId) {
        const { data: reports, error: reportsError } = await supabase
          .from('profiles')
          .select('id')
          .eq('manager_id', managerId);

        if (reportsError) return { data: [], success: false, error: reportsError.message };

        const ids = (reports || []).map((r: { id: string }) => r.id);
        if (ids.length === 0) return { data: [], success: true };
        query = query.in('user_id', ids);
      }

      const { data, error } = await query;
      if (error) return { data: [], success: false, error: error.message };
      return { data: (data || []) as WorkLogWithProfile[], success: true };
    } catch (err: any) {
      return { data: [], success: false, error: err.message };
    }
  },

  // ============================================================================
  // BACKFILL ATTENDANCE ACTIONS
  // ============================================================================

  fetchBackfillPermissions: async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('backfill_permissions')
        .select('*')
        .eq('user_id', userId)
        .eq('is_used', false);

      if (error) return { success: false, error: error.message };

      set({ backfillPermissions: (data as BackfillPermission[]) || [] });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  grantBackfillPermission: async (userId: string, date: string, ownerId: string) => {
    try {
      const { error } = await supabase
        .from('backfill_permissions')
        .upsert({
          user_id: userId,
          date,
          allowed_by: ownerId,
          is_used: false,
          created_at: new Date().toISOString(),
        }, {
          onConflict: 'user_id,date'
        });

      if (error) return { success: false, error: error.message };
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  submitBackfill: async (userId: string, date: string, checkInTime: string, checkInPlan: string, checkOutTime: string, dayReport: string) => {
    try {
      // The permission check, the work-log write and consuming the permission
      // all happen inside submit_backfill() so they cannot be skipped or replayed.
      const { data: log, error: rpcError } = await supabase.rpc('submit_backfill', {
        p_date: date,
        p_check_in_time: checkInTime,
        p_check_in_plan: checkInPlan,
        p_check_out_time: checkOutTime,
        p_day_report: dayReport,
      });

      if (rpcError) {
        return { success: false, error: parseSupabaseError(rpcError) };
      }

      const logId: string = log.id;
      const requireCheckoutApproval = log.status === 'pending_checkout';

      // Send notifications to manager/owner if needed
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name, manager_id')
          .eq('id', userId)
          .single();

        if (profile) {
          const title = requireCheckoutApproval ? 'Backfill Log Request' : 'Backfilled Attendance';
          const body = requireCheckoutApproval
            ? `${profile.full_name} has backfilled attendance for ${date} and is waiting for approval`
            : `${profile.full_name} has backfilled attendance for ${date}`;
          const notifType = requireCheckoutApproval ? 'checkout_request' : 'checkout_done';

          if (profile.manager_id) {
            sendPushNotification(
              profile.manager_id,
              title,
              body,
              { type: notifType, work_log_id: logId }
            );
          }

          // Notify all owners server-side — Edge Function resolves owner list using
          // service_role key, bypassing RLS.
          sendPushNotificationToRole(
            'owner',
            title,
            body,
            { type: notifType, work_log_id: logId },
            [userId, profile.manager_id].filter(Boolean) as string[]
          );
        }
      } catch (notifErr) {
        if (__DEV__) console.warn('Failed to send backfill notifications:', notifErr);
      }

      // Refresh local permissions
      await get().fetchBackfillPermissions(userId);

      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  // ============================================================================
  // REALTIME SUBSCRIPTIONS
  // ============================================================================

  subscribeToRealtime: (userId: string, role: string, managerId?: string) => {
    if (get().channels.length > 0) return;
    
    const channels: RealtimeChannel[] = [];
    const channelId = Math.random().toString(36).substring(7);
    const isLead = role === 'owner' || role === 'manager';
    let liveRefreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleTeamLiveRefresh = () => {
      if (!isLead) return;
      if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
      liveRefreshTimer = setTimeout(() => {
        liveRefreshTimer = null;
        get().refreshMemberLiveStatus();
      }, 400);
    };

    // A burst of check-ins (the morning rush) refreshes once, not once per row.
    let workLogsTimer: ReturnType<typeof setTimeout> | null = null;
    const refreshWorkLogs = () => {
      if (workLogsTimer) clearTimeout(workLogsTimer);
      workLogsTimer = setTimeout(() => {
        workLogsTimer = null;
        if (role === 'owner') { get().fetchPendingApprovals(); get().fetchStats(); }
        else if (role === 'manager') { get().fetchPendingApprovals(managerId); get().fetchStats(managerId); }
        get().fetchTodayLog(userId);
      }, 800);
    };

    const workLogsChannel = supabase
      .channel(`work_logs_changes_${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'work_logs' }, () => {
        refreshWorkLogs();
        scheduleTeamLiveRefresh();
      })
      .subscribe();

    channels.push(workLogsChannel);
    const tasksChannel = supabase
      .channel(`tasks_changes_${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        get().fetchTodayTasks(userId);
        scheduleTeamLiveRefresh();
      })
      .subscribe();

    channels.push(tasksChannel);
    const announcementsChannel = supabase
      .channel(`announcements_changes_${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, () => get().fetchAnnouncements(role, userId))
      .subscribe();

    channels.push(announcementsChannel);

    if (isLead) {
      const leavesChannel = supabase
        .channel(`leave_requests_changes_${channelId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, () => {
          scheduleTeamLiveRefresh();
        })
        .subscribe();
      channels.push(leavesChannel);
    }

    set({ channels });
  },

  // ============================================================================
  // LEAVE REQUESTS ACTIONS
  // ============================================================================

  fetchLeaveRequests: async (role: string, userId: string) => {
    try {
      set({ isLoadingLeaves: true, leavesError: null });

      let query = supabase
        .from('leave_requests')
        .select(`
          *,
          profiles!leave_requests_user_id_fkey (
            full_name,
            employee_id,
            role,
            department
          )
        `);

      if (role === 'owner') {
        // Owners see all leave requests
        query = query.order('date', { ascending: false });
      } else if (role === 'manager') {
        // Managers see their own and their team's requests
        const { data: teamMembers } = await supabase
          .from('profiles')
          .select('id')
          .eq('manager_id', userId);

        const teamIds = teamMembers ? teamMembers.map((t) => t.id) : [];
        query = query
          .or(`user_id.eq.${userId},user_id.in.(${teamIds.join(',') || userId})`)
          .order('date', { ascending: false });
      } else {
        // Members only see their own requests
        query = query
          .eq('user_id', userId)
          .order('date', { ascending: false });
      }

      const { data, error } = await query;

      if (error) {
        set({ leavesError: error.message, isLoadingLeaves: false });
        return { success: false, error: error.message };
      }

      // Count pending leaves that the current user is eligible to review
      let pendingCount = 0;
      if (role === 'owner') {
        // Owners count all pending requests
        pendingCount = data ? data.filter((l) => l.status === 'pending').length : 0;
      } else if (role === 'manager') {
        // Managers count pending requests from their team only (not self)
        const { data: teamMembers } = await supabase
          .from('profiles')
          .select('id')
          .eq('manager_id', userId);
        const teamIds = teamMembers ? teamMembers.map((t) => t.id) : [];
        pendingCount = data
          ? data.filter((l) => l.status === 'pending' && l.user_id !== userId && teamIds.includes(l.user_id)).length
          : 0;
      }

      set({
        leaveRequests: (data || []) as unknown as LeaveRequestWithProfile[],
        pendingLeavesCount: pendingCount,
        isLoadingLeaves: false,
      });

      return { success: true };
    } catch (err: any) {
      set({ leavesError: err.message, isLoadingLeaves: false });
      return { success: false, error: err.message };
    }
  },

  submitLeaveRequest: async (date: string, reason: string, userId: string, endDate?: string | null) => {
    try {
      set({ isLoadingLeaves: true, leavesError: null });
      // Several days in one request (055); just one day when there's no later end.
      const end = endDate && endDate > date ? endDate : null;
      const when = leaveLabel({ date, end_date: end }, 'd MMM yyyy');

      const { data, error } = await supabase
        .from('leave_requests')
        .insert({
          user_id: userId,
          date,
          ...(end ? { end_date: end } : {}),
          reason,
          status: 'pending',
        })
        .select()
        .single();

      if (error) {
        set({ isLoadingLeaves: false });
        return { success: false, error: error.message };
      }

      // Get user profile details for notification
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, manager_id, role')
        .eq('id', userId)
        .single();

      // If user has a manager, notify manager
      if (profile?.manager_id) {
        sendPushNotification(
          profile.manager_id,
          'Leave Request',
          `${profile.full_name} has requested leave for ${when}`,
          { type: 'leave_request', leave_id: data.id }
        );
      }

      // Notify all owners server-side — Edge Function resolves owner list using
      // service_role key, bypassing RLS.
      sendPushNotificationToRole(
        'owner',
        'Leave Request',
        `${profile?.full_name} has requested leave for ${when}`,
        { type: 'leave_request', leave_id: data.id },
        [userId, profile?.manager_id].filter(Boolean) as string[]
      );

      // Refresh list
      const currentRole = profile?.role || 'member';
      await get().fetchLeaveRequests(currentRole, userId);

      return { success: true };
    } catch (err: any) {
      set({ leavesError: err.message, isLoadingLeaves: false });
      return { success: false, error: err.message };
    }
  },

  approveLeaveRequest: async (leaveId: string, approverId: string) => {
    try {
      set({ isLoadingLeaves: true, leavesError: null });

      const { data, error } = await supabase
        .from('leave_requests')
        .update({
          status: 'approved',
          reviewed_by: approverId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', leaveId)
        .select('user_id, date, end_date')
        .single();

      if (error) {
        set({ isLoadingLeaves: false });
        return { success: false, error: error.message };
      }

      // Notify user
      if (data) {
        sendPushNotification(
          data.user_id,
          'Leave Approved! 🎉',
          `Your leave request for ${leaveLabel(data, 'd MMM yyyy')} has been approved.`,
          { type: 'leave_approved', leave_id: leaveId }
        );
      }

      // Get current user role to refresh correctly
      const { data: approverProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', approverId)
        .single();

      await get().fetchLeaveRequests(approverProfile?.role || 'owner', approverId);

      return { success: true };
    } catch (err: any) {
      set({ leavesError: err.message, isLoadingLeaves: false });
      return { success: false, error: err.message };
    }
  },

  rejectLeaveRequest: async (leaveId: string, approverId: string) => {
    try {
      set({ isLoadingLeaves: true, leavesError: null });

      const { data, error } = await supabase
        .from('leave_requests')
        .update({
          status: 'rejected',
          reviewed_by: approverId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', leaveId)
        .select('user_id, date, end_date')
        .single();

      if (error) {
        set({ isLoadingLeaves: false });
        return { success: false, error: error.message };
      }

      // Notify user
      if (data) {
        sendPushNotification(
          data.user_id,
          'Leave request declined',
          `Your leave request for ${leaveLabel(data, 'd MMM yyyy')} was declined.`,
          { type: 'leave_rejected', leave_id: leaveId }
        );
      }

      // Get current user role to refresh correctly
      const { data: approverProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', approverId)
        .single();

      await get().fetchLeaveRequests(approverProfile?.role || 'owner', approverId);

      return { success: true };
    } catch (err: any) {
      set({ leavesError: err.message, isLoadingLeaves: false });
      return { success: false, error: err.message };
    }
  },

  unsubscribeFromRealtime: () => {
    get().channels.forEach((c) => supabase.removeChannel(c));
    set({ channels: [] });
  },

  reset: () => {
    get().unsubscribeFromRealtime();
    set({
      todayLog: null,
      todayTasks: [],
      pendingApprovals: [],
      pendingApprovalsCount: 0,
      teamMembers: [],
      announcements: [],
      settings: {},
      stats: { totalMembers: 0, activeNow: 0, onLeaveToday: 0, pendingApprovals: 0 },
      channels: [],
      leaveRequests: [],
      pendingLeavesCount: 0,
      isLoadingLeaves: false,
      leavesError: null,
    });
  },
}));
