// ============================================================================
// VEBOSSO EMS — Owner Inbox ("Needs you now")
// Everything waiting on the owner, in one place:
//   check-ins · checkouts (incl. backfilled days) · leave requests ·
//   documents · employee details edit requests · salary requests ·
//   travel expenses · finished tasks · newly added self tasks · bug reports ·
//   unread chat messages
// useOwnerInbox() gathers it and keeps it live; NeedsYouCard is the dashboard
// summary; OwnerInboxSheet lists every item with its action.
// ============================================================================

import { leaveLabel } from '../lib/leaveDates';
import { findCheckInPhotoMeta, formatPhotoStamp } from '../lib/checkInPhotoMeta';
import { CheckInPhotoMeta } from '../types/database';
import { Feather } from '@expo/vector-icons';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { useFocusEffect } from 'expo-router';
import { Image } from 'expo-image';
import { imageSource } from '../lib/imageSource';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SmoothTextInput as TextInput } from './SmoothTextInput';
import { Text } from 'react-native-paper';
import { AppTheme as T, appShadow } from '../constants/theme';
import { Alert } from '../lib/alert';
import {
  documentKind,
  fetchAllPendingDocuments,
  fetchWorkLogFiles,
  signDocumentUrls,
  fetchAllSalaryRequests,
  fetchMonthlySalary,
  markSalaryPaid,
  setSalaryExpectedDate,
  openDocumentFile,
  PendingDocument,
  reviewDocument,
  salaryMonthLabel,
  WaitingSalaryRequest,
} from '../lib/employeeRecords';
import { BugReport, fetchBugReports, setBugStatus } from '../lib/bugReports';
import { fetchUnreadChats, markChatRead, UnreadChat } from '../lib/chat';
import { markSelfTaskSeen } from '../lib/selfTasks';
import { answerDetailsEdit, DetailsEditRequest, fetchDetailsEditRequests } from '../lib/employeeDetails';
import {
  fetchAllSubmittedExpenses,
  formatAmount,
  markExpensePaid,
  setExpenseExpectedDate,
  WaitingExpense,
} from '../lib/expenses';
import { supabase } from '../lib/supabase';
import { formatWorkLogDateForMessage } from '../lib/workLogDates';
import { useAuthStore } from '../store/authStore';
import { useWorkStore } from '../store/workStore';
import { EmployeeDocument, LeaveRequestWithProfile, Task, WorkLogWithProfile } from '../types/database';
import { AnimatedPressable } from './AnimatedPressable';
import { ImageViewerModal } from './ImageViewerModal';
import { PaperOutlinedField } from './PaperOutlinedField';
import { PayDateSheet } from './PayDateSheet';
import { ReasonSheet } from './ReasonSheet';
import { SheetFrame } from './SheetFrame';
import { TaskDetailModal } from './TaskDetailModal';
import { UserAvatar } from './UserAvatar';
import { VOICE_TASK_TITLE } from './MemberTasksSheet';
import { VoiceNote } from './VoiceNote';

// ============================================================================
// Data
// ============================================================================

export type InboxKind =
  | 'checkin'
  | 'checkout'
  | 'leave'
  | 'document'
  | 'details'
  | 'salary'
  | 'expense'
  | 'task'
  | 'selftask'
  | 'bug'
  | 'message';

/** A task its assignee finished, waiting for approval (status 'review'). */
export type TaskToReview = Task & { person: { full_name: string; avatar_url: string | null } | null };

/** The owner sees every task (RLS), whoever gave it; oldest finished first. */
const fetchTasksToReview = async (): Promise<{ success: true; data: TaskToReview[] } | { success: false }> => {
  const { data, error } = await supabase
    .from('tasks')
    .select('*, person:profiles!tasks_assigned_to_fkey(full_name, avatar_url)')
    .eq('status', 'review')
    .order('completed_at', { ascending: true });
  if (error) return { success: false };
  return { success: true, data: (data || []) as unknown as TaskToReview[] };
};

/** Tasks people added for themselves that the owner hasn't looked at yet (073), oldest first. */
const fetchNewSelfTasks = async (): Promise<{ success: true; data: TaskToReview[] } | { success: false }> => {
  const { data, error } = await supabase
    .from('tasks')
    .select('*, person:profiles!tasks_assigned_to_fkey(full_name, avatar_url)')
    .eq('self_added', true)
    .eq('owner_seen', false)
    .in('status', ['pending', 'in_progress'])
    .order('created_at', { ascending: true });
  if (error) return { success: false };
  return { success: true, data: (data || []) as unknown as TaskToReview[] };
};

/** Bug reports not marked fixed yet, oldest first. */
const fetchOpenBugs = async (): Promise<{ success: true; data: BugReport[] } | { success: false }> => {
  const res = await fetchBugReports();
  if (!res.success) return { success: false };
  return { success: true, data: res.data.filter((b) => b.status === 'open').reverse() };
};

const KINDS: {
  key: InboxKind;
  one: string;
  many: string;
  icon: keyof typeof Feather.glyphMap;
  color: string;
  soft: string;
}[] = [
  { key: 'checkin', one: 'check-in', many: 'check-ins', icon: 'log-in', color: T.amber, soft: T.amberSoft },
  { key: 'checkout', one: 'checkout', many: 'checkouts', icon: 'log-out', color: T.violet, soft: T.violetSoft },
  { key: 'leave', one: 'leave request', many: 'leave requests', icon: 'sun', color: T.blue, soft: T.blueSoft },
  { key: 'document', one: 'document', many: 'documents', icon: 'file-text', color: T.coral, soft: T.coralSoft },
  { key: 'details', one: 'details edit request', many: 'details edit requests', icon: 'user', color: T.blue, soft: T.blueSoft },
  { key: 'salary', one: 'salary request', many: 'salary requests', icon: 'credit-card', color: T.green, soft: T.greenSoft },
  { key: 'expense', one: 'travel expense', many: 'travel expenses', icon: 'navigation', color: T.violet, soft: T.violetSoft },
  { key: 'task', one: 'task approval', many: 'task approvals', icon: 'check-square', color: T.violet, soft: T.violetSoft },
  { key: 'selftask', one: 'new self task', many: 'new self tasks', icon: 'plus-square', color: T.blue, soft: T.blueSoft },
  { key: 'bug', one: 'bug report', many: 'bug reports', icon: 'alert-octagon', color: T.coral, soft: T.coralSoft },
  { key: 'message', one: 'message', many: 'messages', icon: 'message-circle', color: T.inkSoft, soft: T.soft },
];

const loadExtras = async () => {
  const [docs, details, salary, expenses, tasks, selfTasks, bugs, messages] = await Promise.all([
    fetchAllPendingDocuments(),
    fetchDetailsEditRequests(),
    fetchAllSalaryRequests(),
    fetchAllSubmittedExpenses(),
    fetchTasksToReview(),
    fetchNewSelfTasks(),
    fetchOpenBugs(),
    fetchUnreadChats(),
  ]);
  return { docs, details, salary, expenses, tasks, selfTasks, bugs, messages };
};

export interface OwnerInbox {
  checkIns: WorkLogWithProfile[];
  checkOuts: WorkLogWithProfile[];
  leaves: LeaveRequestWithProfile[];
  documents: PendingDocument[];
  /** People asking to edit their employee details again. */
  detailsEdits: DetailsEditRequest[];
  salary: WaitingSalaryRequest[];
  expenses: WaitingExpense[];
  /** Finished tasks waiting for approval. */
  tasks: TaskToReview[];
  /** Newly added self tasks the owner hasn't looked at. */
  selfTasks: TaskToReview[];
  /** Bug reports not fixed yet. */
  bugs: BugReport[];
  /** One entry per person with unread chat messages. */
  messages: UnreadChat[];
  counts: Record<InboxKind, number>;
  total: number;
  refresh: () => Promise<void>;
}

/** Everything waiting on the owner, refreshed on focus and in realtime. */
export function useOwnerInbox(): OwnerInbox {
  const ownerId = useAuthStore((s) => s.profile?.id);
  const pendingApprovals = useWorkStore((s) => s.pendingApprovals);
  const leaveRequests = useWorkStore((s) => s.leaveRequests);
  const fetchLeaveRequests = useWorkStore((s) => s.fetchLeaveRequests);

  const [documents, setDocuments] = useState<PendingDocument[]>([]);
  const [detailsEdits, setDetailsEdits] = useState<DetailsEditRequest[]>([]);
  const [salary, setSalary] = useState<WaitingSalaryRequest[]>([]);
  const [expenses, setExpenses] = useState<WaitingExpense[]>([]);
  const [tasks, setTasks] = useState<TaskToReview[]>([]);
  const [selfTasks, setSelfTasks] = useState<TaskToReview[]>([]);
  const [bugs, setBugs] = useState<BugReport[]>([]);
  const [messages, setMessages] = useState<UnreadChat[]>([]);

  const applyExtras = useCallback((res: Awaited<ReturnType<typeof loadExtras>>) => {
    if (res.docs.success) setDocuments(res.docs.data);
    if (res.details.success) setDetailsEdits(res.details.data);
    if (res.salary.success) setSalary(res.salary.data);
    if (res.expenses.success) setExpenses(res.expenses.data);
    if (res.tasks.success) setTasks(res.tasks.data);
    if (res.selfTasks.success) setSelfTasks(res.selfTasks.data);
    if (res.bugs.success) setBugs(res.bugs.data);
    if (res.messages.success) setMessages(res.messages.data);
  }, []);

  const refresh = useCallback(async () => {
    const [extras] = await Promise.all([
      loadExtras(),
      ownerId ? fetchLeaveRequests('owner', ownerId) : Promise.resolve(),
    ]);
    applyExtras(extras);
  }, [applyExtras, fetchLeaveRequests, ownerId]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadExtras().then((res) => active && applyExtras(res));
      if (ownerId) void fetchLeaveRequests('owner', ownerId);
      return () => {
        active = false;
      };
    }, [applyExtras, fetchLeaveRequests, ownerId])
  );

  // Check-ins/checkouts already stream into the work store; these are the rest.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 1500);
    };
    const channel = supabase.channel(`owner_inbox_${Math.random().toString(36).slice(2, 8)}`);
    for (const table of ['employee_documents', 'employee_details', 'salary_requests', 'expense_claims', 'tasks', 'chat_messages', 'leave_requests', 'bug_reports']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [refresh]);

  return useMemo(() => {
    const checkIns = pendingApprovals.filter((w) => w.status === 'pending_approval');
    const checkOuts = pendingApprovals.filter((w) => w.status === 'pending_checkout');
    const leaves = leaveRequests.filter((l) => l.status === 'pending');
    const counts: Record<InboxKind, number> = {
      checkin: checkIns.length,
      checkout: checkOuts.length,
      leave: leaves.length,
      document: documents.length,
      details: detailsEdits.length,
      salary: salary.length,
      expense: expenses.length,
      task: tasks.length,
      selftask: selfTasks.length,
      bug: bugs.length,
      message: messages.reduce((n, m) => n + m.count, 0),
    };
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return { checkIns, checkOuts, leaves, documents, detailsEdits, salary, expenses, tasks, selfTasks, bugs, messages, counts, total, refresh };
  }, [pendingApprovals, leaveRequests, documents, detailsEdits, salary, expenses, tasks, selfTasks, bugs, messages, refresh]);
}

// ============================================================================
// Dashboard card
// ============================================================================

export function NeedsYouCard({
  inbox,
  onOpen,
}: {
  inbox: OwnerInbox;
  onOpen: (filter: InboxKind | 'all') => void;
}) {
  const waiting = KINDS.filter((k) => inbox.counts[k.key] > 0);

  return (
    <View style={styles.card}>
      <View style={styles.cardGlow} />
      <View style={styles.cardHead}>
        <View style={styles.cardDot} />
        <Text style={styles.cardEyebrow}>Needs you now</Text>
        <View style={styles.cardTotal}>
          <Text style={styles.cardTotalText}>{inbox.total}</Text>
        </View>
      </View>

      {waiting.map((k) => {
        const n = inbox.counts[k.key];
        return (
          <Pressable
            key={k.key}
            onPress={() => onOpen(k.key)}
            style={({ pressed }) => [styles.cardLine, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`${n} ${n === 1 ? k.one : k.many}`}
          >
            <Feather name={k.icon} size={15} color="rgba(255,255,255,0.7)" />
            <Text style={styles.cardLineText}>
              <Text style={styles.cardLineCount}>{n}</Text> {n === 1 ? k.one : k.many}
            </Text>
            <Feather name="chevron-right" size={15} color="rgba(255,255,255,0.45)" />
          </Pressable>
        );
      })}

      <AnimatedPressable scaleTo={0.97} onPress={() => onOpen('all')} style={styles.cardCta}>
        <Text style={styles.cardCtaText}>Review all</Text>
        <Feather name="arrow-right" size={16} color={T.ink} />
      </AnimatedPressable>
    </View>
  );
}

// ============================================================================
// Review sheet
// ============================================================================

export function OwnerInboxSheet({
  inbox,
  initialFilter,
  onDismiss,
  onMessage,
  onOpenChat,
}: {
  inbox: OwnerInbox;
  initialFilter: InboxKind | 'all';
  onDismiss: () => void;
  onMessage: (message: string) => void;
  /** Opens that person's sheet on their chat. */
  onOpenChat?: (memberId: string) => void;
}) {
  const ownerId = useAuthStore((s) => s.profile?.id);
  const approveCheckIn = useWorkStore((s) => s.approveCheckIn);
  const rejectCheckIn = useWorkStore((s) => s.rejectCheckIn);
  const approveLeaveRequest = useWorkStore((s) => s.approveLeaveRequest);
  const rejectLeaveRequest = useWorkStore((s) => s.rejectLeaveRequest);
  const approveTask = useWorkStore((s) => s.approveTask);
  const rejectTask = useWorkStore((s) => s.rejectTask);

  const [filter, setFilter] = useState<InboxKind | 'all'>(initialFilter);
  const [busy, setBusy] = useState<string | null>(null);
  const me = useAuthStore((s) => s.profile);
  // A new self task open to read and comment on.
  const [openSelfTask, setOpenSelfTask] = useState<TaskToReview | null>(null);

  const run = async (
    key: string,
    action: () => Promise<{ success: boolean; error?: string }>,
    done: string,
    refresh = true,
  ) => {
    setBusy(key);
    const res = await action();
    if (res.success && refresh) await inbox.refresh();
    setBusy(null);
    onMessage(res.success ? done : res.error || 'Something went wrong');
  };

  // Sending something back asks what needs to change, and the person sees it.
  const [sendingBack, setSendingBack] = useState<{
    id: string;
    title: string;
    who?: string | null;
    action: (reason: string) => Promise<{ success: boolean; error?: string }>;
    done: string;
    refresh?: boolean;
  } | null>(null);

  // Pick the day a salary / expense will be paid, and tell the person.
  const [dating, setDating] = useState<{
    id: string;
    title: string;
    subtitle?: string;
    who: string;
    initial?: string | null;
    action: (date: string) => Promise<{ success: boolean; error?: string }>;
  } | null>(null);

  // Salary being paid: the amount is asked for, starting at their monthly salary.
  const [paying, setPaying] = useState<WaitingSalaryRequest | null>(null);
  const [amountText, setAmountText] = useState('');
  const [amountError, setAmountError] = useState('');

  const openSalaryPayment = async (r: WaitingSalaryRequest) => {
    const monthly = await fetchMonthlySalary(r.user_id);
    setAmountText(monthly.success && monthly.data ? String(monthly.data) : '');
    setAmountError('');
    setPaying(r);
  };

  const confirmSalaryPayment = () => {
    if (!paying) return;
    const trimmed = amountText.replace(/[,\s₹]/g, '');
    const amount = trimmed ? Number(trimmed) : null;
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0)) {
      return setAmountError('Enter a valid amount');
    }
    const r = paying;
    setPaying(null);
    void run(r.id, () => markSalaryPaid(r.user_id, r.month, ownerId!, amount), 'Marked as paid');
  };

  if (!ownerId) return null;

  const show =(k: InboxKind) => (filter === 'all' || filter === k) && inbox.counts[k] > 0;
  const whenLabel = (date: string) => formatWorkLogDateForMessage(date) ?? format(parseISO(date), 'd MMM');

  const workLogItem = (w: WorkLogWithProfile, isCheckout: boolean) => (
    <InboxItem
      key={w.id}
      name={w.profiles?.full_name}
      avatar={w.profiles?.avatar_url}
      meta={[
        `${isCheckout ? 'Checkout' : 'Check-in'} · ${whenLabel(w.date)}`,
        // A check-in shows its time in; a checkout shows its time out.
        // When the check-in was never approved the two boxes below carry the times.
        isCheckout
          ? !w.check_in_approved ? 'Check-in not approved' : w.check_out_time ? `Out ${format(parseISO(w.check_out_time), 'h:mm a')}` : null
          : w.check_in_time ? `In ${format(parseISO(w.check_in_time), 'h:mm a')}` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      body={isCheckout && !w.check_in_approved ? null : isCheckout ? w.day_report : w.check_in_plan}
      extra={
        <>
          {/* Day was never checked in by the owner: show the morning and the evening as two labelled parts. */}
          {isCheckout && !w.check_in_approved ? (
            <>
              <View style={[styles.noteBox, styles.noteBoxAmber]}>
                <Text style={[styles.noteLabel, { color: T.amber }]}>
                  Check-in{w.check_in_time ? ` · ${format(parseISO(w.check_in_time), 'h:mm a')}` : ''} · not approved
                </Text>
                <Text style={styles.noteText}>{w.check_in_plan || 'No plan added'}</Text>
              </View>
              <View style={styles.noteBox}>
                <Text style={styles.noteLabel}>
                  Checkout{w.check_out_time ? ` · ${format(parseISO(w.check_out_time), 'h:mm a')}` : ''}
                </Text>
                <Text style={styles.noteText}>{w.day_report || 'No report added'}</Text>
              </View>
            </>
          ) : null}
          <WorkLogPhotos
            groups={
              isCheckout
                ? [
                    { label: 'Checkout', paths: w.check_out_photos ?? [] },
                    { label: 'Check-in', paths: w.check_in_photos ?? [], meta: w.check_in_photo_meta },
                  ]
                : [{ label: 'Check-in', paths: w.check_in_photos ?? [], meta: w.check_in_photo_meta }]
            }
          />
          <WorkLogFiles workLogId={w.id} withCheckout={isCheckout} onMessage={onMessage} />
        </>
      }
      busy={busy === w.id}
      actions={[
        {
          label: 'Send back',
          tone: 'reject',
          onPress: () =>
            setSendingBack({
              id: w.id,
              title: isCheckout ? 'Send checkout back' : 'Send check-in back',
              who: w.profiles?.full_name,
              action: (reason) => rejectCheckIn(w.id, ownerId, reason),
              done: 'Sent back',
              refresh: false,
            }),
        },
        {
          label: 'Approve',
          tone: 'approve',
          onPress: () => run(w.id, () => approveCheckIn(w.id, ownerId), 'Approved', false),
        },
      ]}
    />
  );

  const empty = filter !== 'all' && inbox.counts[filter] === 0;

  return (
    <>
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title="Needs you"
      subtitle={inbox.total === 0 ? 'All caught up' : `${inbox.total} waiting`}
      icon="inbox"
      iconColor={T.amber}
      iconBg={T.amberSoft}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipsWrap}
      >
        <Chip label="All" count={inbox.total} active={filter === 'all'} onPress={() => setFilter('all')} />
        {KINDS.map((k) => (
          <Chip
            key={k.key}
            label={k.many[0].toUpperCase() + k.many.slice(1)}
            count={inbox.counts[k.key]}
            active={filter === k.key}
            onPress={() => setFilter(k.key)}
          />
        ))}
      </ScrollView>

      {inbox.total === 0 || empty ? (
        <View style={styles.empty}>
          <Feather name="check-circle" size={22} color={T.green} />
          <Text style={styles.emptyText}>Nothing waiting here</Text>
        </View>
      ) : null}

      {show('checkin') ? <Section kind="checkin" /> : null}
      {show('checkin') ? inbox.checkIns.map((w) => workLogItem(w, false)) : null}

      {show('checkout') ? <Section kind="checkout" /> : null}
      {show('checkout') ? inbox.checkOuts.map((w) => workLogItem(w, true)) : null}

      {show('leave') ? <Section kind="leave" /> : null}
      {show('leave')
        ? inbox.leaves.map((l) => (
            <InboxItem
              key={l.id}
              name={l.profiles?.full_name}
              meta={`Leave · ${leaveLabel(l)}`}
              body={l.reason}
              busy={busy === l.id}
              actions={[
                {
                  label: 'Decline',
                  tone: 'reject',
                  onPress: () => run(l.id, () => rejectLeaveRequest(l.id, ownerId), 'Leave declined', false),
                },
                {
                  label: 'Approve',
                  tone: 'approve',
                  onPress: () => run(l.id, () => approveLeaveRequest(l.id, ownerId), 'Leave approved', false),
                },
              ]}
            />
          ))
        : null}

      {show('document') ? <Section kind="document" /> : null}
      {show('document')
        ? inbox.documents.map((d) => (
            <InboxItem
              key={d.id}
              name={d.person?.full_name}
              avatar={d.person?.avatar_url}
              meta={`${documentKind(d.mime_type) === 'image' ? 'Photo' : documentKind(d.mime_type).toUpperCase()} · ${formatDistanceToNow(new Date(d.created_at), { addSuffix: true })}`}
              body={d.name}
              extra={<DocumentPreview doc={d} onMessage={onMessage} />}
              busy={busy === d.id}
              actions={[
                {
                  label: 'Send back',
                  tone: 'reject',
                  onPress: () => run(d.id, () => reviewDocument(d, 'rejected', ownerId), 'Document sent back'),
                },
                {
                  label: 'Approve',
                  tone: 'approve',
                  onPress: () => run(d.id, () => reviewDocument(d, 'approved', ownerId), 'Document approved'),
                },
              ]}
            />
          ))
        : null}

      {show('details') ? <Section kind="details" /> : null}
      {show('details')
        ? inbox.detailsEdits.map((r) => (
            <InboxItem
              key={`details-${r.user_id}`}
              name={r.person?.full_name}
              avatar={r.person?.avatar_url}
              meta={`Employee details · asked ${format(parseISO(r.edit_requested_at), 'd MMM, h:mm a')}`}
              body="Wants to edit their employee details. Approving lets them make one edit; it locks again once saved."
              busy={busy === `details-${r.user_id}`}
              actions={[
                {
                  label: 'Keep as is',
                  tone: 'reject',
                  onPress: () =>
                    run(`details-${r.user_id}`, () => answerDetailsEdit(r.user_id, false), 'Kept as it is'),
                },
                {
                  label: 'Approve',
                  tone: 'approve',
                  onPress: () =>
                    run(`details-${r.user_id}`, () => answerDetailsEdit(r.user_id, true), 'They can edit their details now'),
                },
              ]}
            />
          ))
        : null}

      {show('salary') ? <Section kind="salary" /> : null}
      {show('salary')
        ? inbox.salary.map((r) => (
            <InboxItem
              key={r.id}
              name={r.person?.full_name}
              avatar={r.person?.avatar_url}
              meta={`${r.requested_at ? `Asked ${formatDistanceToNow(new Date(r.requested_at), { addSuffix: true })}` : 'Salary'}${r.expected_on ? ` · to be paid by ${format(parseISO(r.expected_on), 'd MMM')}` : ''}`}
              body={`Salary for ${salaryMonthLabel(r.month)}`}
              busy={busy === r.id}
              actions={[
                {
                  label: r.expected_on ? `Pay date · ${format(parseISO(r.expected_on), 'd MMM')}` : 'Set pay date',
                  tone: 'plain',
                  onPress: () =>
                    setDating({
                      id: r.id,
                      title: 'Salary pay date',
                      subtitle: `${r.person?.full_name ?? 'Employee'} · ${salaryMonthLabel(r.month)}`,
                      who: r.person?.full_name?.split(' ')[0] ?? 'them',
                      initial: r.expected_on,
                      action: (date) => setSalaryExpectedDate(r.user_id, r.month, date),
                    }),
                },
                {
                  label: 'Mark as paid',
                  tone: 'approve',
                  onPress: () => void openSalaryPayment(r),
                },
              ]}
            />
          ))
        : null}

      {show('task') ? <Section kind="task" /> : null}
      {show('task')
        ? inbox.tasks.map((t) => (
            <InboxItem
              key={t.id}
              name={t.person?.full_name}
              avatar={t.person?.avatar_url}
              meta={t.completed_at ? `Finished ${formatDistanceToNow(new Date(t.completed_at), { addSuffix: true })}` : 'Finished'}
              body={t.title === VOICE_TASK_TITLE ? '🎤 Voice task' : t.title}
              bodyBold
              extra={
                <>
                  {t.voice_path ? <VoiceNote path={t.voice_path} durationMs={t.voice_ms} /> : null}
                  {t.completion_note ? (
                    <View style={styles.noteBox}>
                      <Text style={styles.noteLabel}>Their note</Text>
                      <Text style={styles.noteText}>{t.completion_note}</Text>
                    </View>
                  ) : (
                    <Text style={styles.noNote}>No note added</Text>
                  )}
                </>
              }
              busy={busy === t.id}
              actions={[
                {
                  label: 'Send back',
                  tone: 'reject',
                  onPress: () =>
                    setSendingBack({
                      id: t.id,
                      title: 'Send task back',
                      who: t.person?.full_name,
                      action: (reason) => rejectTask(t.id, ownerId, reason),
                      done: 'Task sent back',
                    }),
                },
                {
                  label: 'Approve',
                  tone: 'approve',
                  onPress: () => run(t.id, () => approveTask(t.id, ownerId), 'Task approved'),
                },
              ]}
            />
          ))
        : null}

      {show('selftask') ? <Section kind="selftask" /> : null}
      {show('selftask')
        ? inbox.selfTasks.map((t) => (
            <InboxItem
              key={t.id}
              name={t.person?.full_name}
              avatar={t.person?.avatar_url}
              meta={`Added ${formatDistanceToNow(new Date(t.created_at), { addSuffix: true })}${t.status === 'in_progress' ? ' · running' : ''}`}
              body={t.title}
              bodyBold
              busy={busy === t.id}
              actions={[
                {
                  label: 'Comment',
                  tone: 'plain',
                  // Opening it to comment counts as seen.
                  onPress: () => {
                    setOpenSelfTask(t);
                    void markSelfTaskSeen(t.id);
                  },
                },
                {
                  label: 'Seen',
                  tone: 'approve',
                  onPress: () => run(t.id, () => markSelfTaskSeen(t.id), 'Marked seen'),
                },
              ]}
            />
          ))
        : null}

      {show('bug') ? <Section kind="bug" /> : null}
      {show('bug')
        ? inbox.bugs.map((b) => (
            <InboxItem
              key={b.id}
              name={b.reporter_name ?? 'Someone'}
              meta={[
                formatDistanceToNow(new Date(b.created_at), { addSuffix: true }),
                b.place,
                b.screenshots?.length ? `${b.screenshots.length} screenshot${b.screenshots.length === 1 ? '' : 's'}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              body={b.description}
              busy={busy === b.id}
              actions={[
                {
                  label: 'Mark fixed',
                  tone: 'approve',
                  onPress: () => run(b.id, () => setBugStatus(b.id, 'fixed'), 'Marked fixed'),
                },
              ]}
            />
          ))
        : null}

      {show('expense') ? <Section kind="expense" /> : null}
      {show('expense')
        ? inbox.expenses.map((x) => (
            <InboxItem
              key={x.id}
              name={x.person?.full_name}
              avatar={x.person?.avatar_url}
              meta={`Spent ${format(parseISO(x.spent_on), 'd MMM')}${x.expected_on ? ` · to be paid by ${format(parseISO(x.expected_on), 'd MMM')}` : ''}`}
              amount={formatAmount(x.amount) ?? 'No amount'}
              body={x.description || (x.photos?.length ? 'Receipt photos only' : null)}
              extra={
                <WorkLogPhotos bucket="expenses" groups={[{ label: 'Receipts', paths: x.photos ?? [] }]} />
              }
              busy={busy === x.id}
              actions={[
                {
                  label: x.expected_on ? `Pay date · ${format(parseISO(x.expected_on), 'd MMM')}` : 'Set pay date',
                  tone: 'plain',
                  onPress: () =>
                    setDating({
                      id: x.id,
                      title: 'Expense pay date',
                      subtitle: `${x.person?.full_name ?? 'Employee'} · ${formatAmount(x.amount) ?? 'expense'}`,
                      who: x.person?.full_name?.split(' ')[0] ?? 'them',
                      initial: x.expected_on,
                      action: (date) => setExpenseExpectedDate(x, date),
                    }),
                },
                {
                  label: 'Mark as paid',
                  tone: 'approve',
                  onPress: () =>
                    Alert.alert(
                      'Mark as paid?',
                      `${x.person?.full_name ?? 'They'} will be told this expense has been paid.`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Mark paid',
                          onPress: () => void run(x.id, () => markExpensePaid(x, ownerId), 'Marked as paid'),
                        },
                      ],
                    ),
                },
              ]}
            />
          ))
        : null}

      {show('message') ? <Section kind="message" /> : null}
      {show('message')
        ? inbox.messages.map((m) => (
            <InboxItem
              key={m.memberId}
              name={m.person?.full_name}
              avatar={m.person?.avatar_url}
              meta={`${m.count > 1 ? `${m.count} new · ` : ''}${formatDistanceToNow(new Date(m.latest.created_at), { addSuffix: true })}`}
              body={m.latest.body ?? (m.latest.audio_path ? null : '🎤 Voice message')}
              extra={
                m.latest.audio_path ? <VoiceNote path={m.latest.audio_path} durationMs={m.latest.audio_ms} /> : undefined
              }
              busy={busy === m.memberId}
              actions={[
                {
                  label: 'Mark read',
                  tone: 'plain',
                  onPress: () =>
                    run(
                      m.memberId,
                      async () => {
                        await markChatRead(m.memberId);
                        return { success: true };
                      },
                      'Marked read',
                    ),
                },
                ...(onOpenChat
                  ? [{ label: 'Reply', tone: 'approve' as const, onPress: () => onOpenChat(m.memberId) }]
                  : []),
              ]}
            />
          ))
        : null}
    </SheetFrame>

    <TaskDetailModal
      visible={!!openSelfTask}
      onDismiss={() => {
        setOpenSelfTask(null);
        void inbox.refresh();
      }}
      task={openSelfTask ? { ...openSelfTask, assignee: undefined } : null}
      viewer={me ? { id: me.id, name: me.full_name, isOwner: true } : undefined}
    />

    {sendingBack ? (
      <ReasonSheet
        title={sendingBack.title}
        subtitle={sendingBack.who ?? undefined}
        hint={`${sendingBack.who?.split(' ')[0] ?? 'They'} will see this and can change it.`}
        onConfirm={(reason) => run(sendingBack.id, () => sendingBack.action(reason), sendingBack.done, sendingBack.refresh)}
        onDismiss={() => setSendingBack(null)}
      />
    ) : null}

    {dating ? (
      <PayDateSheet
        title={dating.title}
        subtitle={dating.subtitle}
        who={dating.who}
        initial={dating.initial}
        onConfirm={(date) => run(dating.id, () => dating.action(date), 'They have been told')}
        onDismiss={() => setDating(null)}
      />
    ) : null}

    {paying ? (
      <SheetFrame
        visible
        onDismiss={() => setPaying(null)}
        title="Mark salary paid"
        subtitle={`${paying.person?.full_name ?? 'Employee'} · ${salaryMonthLabel(paying.month)}`}
        icon="credit-card"
        iconColor={T.green}
        iconBg={T.greenSoft}
        footer={
          <View>
            {amountError ? <Text style={styles.amountError}>{amountError}</Text> : null}
            <Pressable style={styles.payBtn} onPress={confirmSalaryPayment} accessibilityRole="button">
              <Text style={styles.payBtnText}>Mark as paid</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.amountLabel}>Amount paid</Text>
        <View style={styles.amountRow}>
          <Text style={styles.amountRupee}>₹</Text>
          <TextInput
            value={amountText}
            onChangeText={(t) => {
              setAmountText(t);
              if (amountError) setAmountError('');
            }}
            style={styles.amountInput}
            keyboardType="decimal-pad"
            maxLength={12}
            autoFocus
            placeholder="Leave empty if not recording"
            placeholderTextColor={T.mute}
            returnKeyType="done"
            onSubmitEditing={confirmSalaryPayment}
          />
        </View>
        <Text style={styles.amountHint}>
          Starts at their monthly salary. {paying.person?.full_name ?? 'They'} will be told it is paid, with this amount.
        </Text>
      </SheetFrame>
    ) : null}
    </>
  );
}

// ----------------------------------------------------------------------------

function Chip({
  label,
  count,
  active,
  onPress,
}: {
  label: string;
  count: number;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>
        {label}
        {count > 0 ? <Text style={[styles.chipCount, active && styles.chipTextActive]}> {count}</Text> : null}
      </Text>
    </Pressable>
  );
}

function Section({ kind }: { kind: InboxKind }) {
  const k = KINDS.find((x) => x.key === kind)!;
  return (
    <View style={styles.section}>
      <View style={[styles.sectionIcon, { backgroundColor: k.soft }]}>
        <Feather name={k.icon} size={13} color={k.color} />
      </View>
      <Text style={styles.sectionText}>{k.many[0].toUpperCase() + k.many.slice(1)}</Text>
    </View>
  );
}

/**
 * The file waiting for approval, in the card itself so it is seen before
 * Approve / Reject. A photo opens big in a popup when tapped; a PDF / Word file
 * is a tile that opens it in the phone's app.
 */
function DocumentPreview({ doc, onMessage }: { doc: PendingDocument; onMessage: (message: string) => void }) {
  const kind = documentKind(doc.mime_type);
  const isImage = kind === 'image';
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [enlarged, setEnlarged] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.storage
      .from('documents')
      .createSignedUrl(doc.file_path, 600)
      .then(({ data }) => {
        if (!active) return;
        if (data?.signedUrl) setUrl(data.signedUrl);
        else setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [doc.file_path]);

  const open = async () => {
    if (!url) return;
    if (isImage) return setEnlarged(true);
    const res = await openDocumentFile(doc, url);
    if (!res.success) onMessage(res.error);
  };

  return (
    <>
      <Pressable
        style={isImage ? styles.docPreview : styles.docFile}
        disabled={!url}
        onPress={() => void open()}
        accessibilityRole="button"
        accessibilityLabel={`Open ${doc.name}`}
      >
        {isImage ? (
          url ? (
            <Image source={{ uri: url, cacheKey: doc.file_path }} style={styles.docPreviewImage} contentFit="cover" cachePolicy="disk" />
          ) : failed ? (
            <Feather name="alert-circle" size={20} color={T.mute} />
          ) : (
            <ActivityIndicator color={T.charcoal} />
          )
        ) : (
          <>
            <Feather name="file-text" size={20} color={T.inkSoft} />
            <Text style={styles.docFileText}>{kind.toUpperCase()} · tap to open</Text>
          </>
        )}
      </Pressable>
      {isImage ? (
        <ImageViewerModal uri={enlarged ? url : null} title={doc.name} onDismiss={() => setEnlarged(false)} />
      ) : null}
    </>
  );
}

/**
 * Photos on a card (check-in / checkout photos, expense receipts), shown right
 * on the card as a row of thumbnails — no dropdown to open first. Tap one to
 * see it big in a popup.
 */
function WorkLogPhotos({
  groups,
  bucket = 'checkouts',
}: {
  groups: { label: string; paths: string[]; meta?: CheckInPhotoMeta[] | null }[];
  bucket?: string;
}) {
  const withPhotos = groups.filter((g) => g.paths.length > 0);
  const pathKey = withPhotos.flatMap((g) => g.paths).join('|');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [enlarged, setEnlarged] = useState<{
    path: string;
    caption?: string | null;
    warning?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!pathKey) return;
    let active = true;
    supabase.storage
      .from(bucket)
      .createSignedUrls(pathKey.split('|'), 3600)
      .then(({ data }) => {
        if (!active) return;
        const map: Record<string, string> = {};
        for (const item of data || []) if (item.path && item.signedUrl) map[item.path] = item.signedUrl;
        setUrls(map);
      });
    return () => {
      active = false;
    };
  }, [bucket, pathKey]);

  if (withPhotos.length === 0) return null;

  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      <ImageViewerModal
        uri={enlarged ? urls[enlarged.path] ?? null : null}
        caption={enlarged?.caption}
        warning={enlarged?.warning}
        onDismiss={() => setEnlarged(null)}
      />
      {withPhotos.map((g) => (
        <View key={g.label}>
          {withPhotos.length > 1 ? <Text style={styles.photoGroup}>{g.label}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {g.paths.map((path, index) => {
              const stamp = formatPhotoStamp(findCheckInPhotoMeta(g.meta, path, index));
              return (
                <Pressable
                  key={path}
                  onPress={() => urls[path] && setEnlarged({ path, caption: stamp?.overlay, warning: stamp?.warning })}
                  accessibilityRole="button"
                  accessibilityLabel={`${g.label} photo`}
                >
                  {urls[path] ? (
                    <Image source={imageSource(urls[path])} style={styles.photoThumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.photoThumb, styles.photoThumbLoading]}>
                      <ActivityIndicator size="small" color={T.charcoal} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
          {g.paths.map((path, index) => {
            const stamp = formatPhotoStamp(findCheckInPhotoMeta(g.meta, path, index));
            if (!stamp) return null;
            return (
              <View key={`stamp-${path}`} style={{ marginTop: 4, gap: 2 }}>
                <Text style={{ fontFamily: 'Inter_500Medium', fontSize: 11.5, color: T.inkSoft }} numberOfLines={2}>
                  {stamp.inline}
                </Text>
                {stamp.warning ? (
                  <Text style={{ fontFamily: 'Inter_600SemiBold', fontSize: 11.5, color: T.coral }}>
                    {stamp.warning}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/**
 * PDF / Word files attached at check-in (and at checkout, on a checkout card),
 * one row each — tap to open in the phone's app (a new tab on the web).
 */
function WorkLogFiles({
  workLogId,
  withCheckout,
  onMessage,
}: {
  workLogId: string;
  withCheckout: boolean;
  onMessage: (message: string) => void;
}) {
  const [files, setFiles] = useState<EmployeeDocument[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const docs = (await fetchWorkLogFiles(workLogId)).filter((d) => withCheckout || d.work_phase !== 'check_out');
      if (!active || docs.length === 0) return;
      const signed = await signDocumentUrls(docs.map((d) => d.file_path));
      if (!active) return;
      setFiles(docs);
      setUrls(signed);
    })();
    return () => {
      active = false;
    };
  }, [workLogId, withCheckout]);

  if (files.length === 0) return null;

  const open = async (d: EmployeeDocument) => {
    const url = urls[d.file_path];
    if (!url) return onMessage('Could not load this file');
    setOpening(d.id);
    const res = await openDocumentFile(d, url);
    setOpening(null);
    if (!res.success) onMessage(res.error);
  };

  return (
    <View style={{ marginTop: 4 }}>
      {files.map((d) => (
        <Pressable
          key={d.id}
          style={({ pressed }) => [styles.workFile, pressed && { opacity: 0.85 }]}
          onPress={() => void open(d)}
          disabled={opening === d.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${d.name}`}
        >
          <Feather name="file-text" size={16} color={T.inkSoft} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.workFileName} numberOfLines={1}>
              {d.name}
            </Text>
            <Text style={styles.workFileMeta}>
              {withCheckout ? (d.work_phase === 'check_out' ? 'Checkout · ' : 'Check-in · ') : ''}tap to open
            </Text>
          </View>
          {opening === d.id ? <ActivityIndicator size="small" color={T.charcoal} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

type Tone = 'approve' | 'reject' | 'plain';

function InboxItem({
  name,
  avatar,
  meta,
  amount,
  body,
  bodyBold,
  extra,
  busy,
  actions,
}: {
  name?: string | null;
  avatar?: string | null;
  meta: string;
  /** A money amount shown large on the right, e.g. an expense. */
  amount?: string | null;
  body?: string | null;
  /** Show the body as a heading (the thing being approved) rather than plain text. */
  bodyBold?: boolean;
  /** Anything between the text and the buttons, e.g. photos. */
  extra?: ReactNode;
  busy: boolean;
  actions: { label: string; tone: Tone; onPress: () => void }[];
}) {
  const displayName = name || 'Someone';
  return (
    <View style={styles.item}>
      <View style={styles.itemHead}>
        <UserAvatar
          uri={avatar}
          size={34}
          label={displayName.substring(0, 2).toUpperCase()}
          style={{ backgroundColor: T.soft }}
          labelStyle={styles.itemAvatarLabel}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.itemName} numberOfLines={1}>{displayName}</Text>
          <Text style={styles.itemMeta} numberOfLines={1}>{meta}</Text>
        </View>
        {amount ? <Text style={styles.itemAmount}>{amount}</Text> : null}
      </View>
      {body ? (
        // Whole text, never cut short: this is what is being approved.
        <Text style={[styles.itemBody, bodyBold && styles.itemBodyBold]}>{body}</Text>
      ) : null}
      {extra}
      <View style={styles.itemActions}>
        {busy ? (
          <ActivityIndicator color={T.charcoal} style={{ flex: 1, height: 38 }} />
        ) : (
          actions.map((a) => (
            <Pressable
              key={a.label}
              onPress={a.onPress}
              style={({ pressed }) => [
                styles.itemBtn,
                a.tone === 'approve' ? styles.btnApprove : a.tone === 'reject' ? styles.btnReject : styles.btnPlain,
                pressed && { opacity: 0.8 },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${a.label} — ${displayName}`}
            >
              <Text
                style={[
                  styles.itemBtnText,
                  a.tone === 'approve' ? { color: T.white } : { color: T.ink },
                ]}
              >
                {a.label}
              </Text>
            </Pressable>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  workFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    backgroundColor: T.soft,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 6,
  },
  workFileName: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.ink },
  workFileMeta: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute, marginTop: 1 },
  docFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 56,
    borderRadius: 14,
    backgroundColor: T.soft,
    paddingHorizontal: 14,
    marginTop: 4,
    marginBottom: 6,
  },
  docFileText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  docPreview: {
    height: 200,
    borderRadius: 14,
    backgroundColor: T.soft,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: 4,
    marginBottom: 6,
  },
  docPreviewImage: { width: '100%', height: '100%' },
  amountLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft, marginBottom: 6 },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amountRupee: { fontFamily: 'Inter_700Bold', fontSize: 20, color: T.inkSoft },
  amountInput: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    backgroundColor: T.soft,
    paddingHorizontal: 14,
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
    color: T.ink,
  },
  amountHint: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 10 },
  amountError: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginBottom: 8 },
  payBtn: {
    height: 48,
    borderRadius: 999,
    backgroundColor: T.charcoal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  payBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
  // Dashboard card
  card: {
    backgroundColor: T.charcoal,
    borderRadius: 22,
    padding: 16,
    overflow: 'hidden',
    marginBottom: 12,
    ...appShadow,
  },
  cardGlow: {
    position: 'absolute',
    top: -58,
    right: -42,
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255,255,255,0.045)',
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  cardDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: T.onDarkAccent,
  },
  cardEyebrow: {
    flex: 1,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.7)',
    letterSpacing: 0.2,
  },
  cardTotal: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    backgroundColor: T.onDarkAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTotalText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: T.charcoalDeep,
  },
  cardLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
  },
  cardLineText: {
    flex: 1,
    fontFamily: 'Inter_500Medium',
    fontSize: 15,
    color: 'rgba(255,255,255,0.85)',
  },
  cardLineCount: {
    fontFamily: 'Inter_700Bold',
    color: T.white,
  },
  cardCta: {
    marginTop: 10,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: T.white,
    paddingHorizontal: 18,
    height: 38,
    borderRadius: 999,
  },
  cardCtaText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: T.ink,
  },

  // Sheet
  chipsWrap: {
    flexGrow: 0,
    marginBottom: 6,
  },
  chips: {
    gap: 8,
    paddingBottom: 4,
  },
  chip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: T.soft,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: T.charcoal,
  },
  chipText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: T.inkSoft,
  },
  chipCount: {
    fontFamily: 'Inter_700Bold',
    color: T.mute,
  },
  chipTextActive: {
    color: T.white,
  },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 32,
  },
  emptyText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
    color: T.mute,
  },
  section: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    marginBottom: 8,
  },
  sectionIcon: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: T.mute,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  item: {
    backgroundColor: T.soft,
    borderRadius: 16,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  itemHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  itemAvatarLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: T.inkSoft,
  },
  itemName: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: T.ink,
  },
  itemAmount: { fontFamily: 'Inter_700Bold', fontSize: 22, color: T.ink, letterSpacing: -0.5 },
  itemMeta: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: T.mute,
    marginTop: 1,
  },
  itemBodyBold: { fontFamily: 'Inter_700Bold', fontSize: 15.5, color: T.ink, lineHeight: 22 },
  noteBox: {
    backgroundColor: T.card,
    borderRadius: 12,
    borderLeftWidth: 3,
    borderLeftColor: T.violet,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 8,
    marginBottom: 4,
  },
  noteBoxAmber: { borderLeftColor: T.amber, marginBottom: 0 },
  noteLabel: { fontFamily: 'Inter_700Bold', fontSize: 11, color: T.violet, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 3 },
  noteText: { fontFamily: 'Inter_400Regular', fontSize: 14, color: T.inkSoft, lineHeight: 20 },
  noNote: { fontFamily: 'Inter_400Regular', fontSize: 13, color: T.mute, marginTop: 6, marginBottom: 2 },
  itemBody: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: T.inkSoft,
    lineHeight: 20,
  },
  photosToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: T.card,
  },
  photosToggleText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: T.inkSoft,
  },
  photoGroup: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: T.mute,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  photoThumbLoading: { alignItems: 'center', justifyContent: 'center' },
  photoThumb: {
    width: 96,
    height: 96,
    borderRadius: 12,
    backgroundColor: T.soft2,
  },
  photoThumbActive: {
    borderWidth: 2,
    borderColor: T.charcoal,
  },
  photoLarge: {
    width: '100%',
    height: 300,
    borderRadius: 14,
    backgroundColor: T.charcoalDeep,
  },
  itemActions: {
    flexDirection: 'row',
    gap: 8,
  },
  itemBtn: {
    flex: 1,
    height: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnApprove: {
    backgroundColor: T.charcoal,
  },
  btnReject: {
    backgroundColor: T.card,
  },
  btnPlain: {
    backgroundColor: T.card,
  },
  itemBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
});
