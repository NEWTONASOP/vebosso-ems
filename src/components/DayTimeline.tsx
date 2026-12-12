// ============================================================================
// VEBOSSO EMS — Attendance day timeline
// Sequential agenda: real times in the left gutter, event cards with a coloured
// accent rail. Sequential rather than to-scale, because an attendance day holds
// only a handful of timestamps and an hour grid would be mostly empty.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { format, parseISO } from 'date-fns';
import React, { useEffect, useState } from 'react';
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { AnimatedPressable } from './AnimatedPressable';
import {
  DayTimeline as DayTimelineData,
  EmptyDayReason,
  TimelineEvent,
  TimelineEventKind,
} from '../lib/attendanceTimeline';
import { AppTheme, appSoftShadow } from '../constants/theme';
import { supabase } from '../lib/supabase';
import { WorkLogAttachmentsSheet } from './WorkLogAttachmentsSheet';
import { RemarksMode, WorkLogRemarks } from './WorkLogRemarks';

/** Only the first few cards animate in — a long list would otherwise crawl. */
const ANIMATED_ITEMS = 8;

const KIND_ICON: Record<TimelineEventKind, React.ComponentProps<typeof Feather>['name']> = {
  'check-in': 'log-in',
  task: 'check-circle',
  'check-out': 'log-out',
  leave: 'sun',
  'sent-back': 'corner-up-left',
  'plan-update': 'edit-3',
};

/**
 * Check-in and check-out titles say what they are ("Checked in"), but a task
 * card shows only the task's own title, which is indistinguishable from any
 * other entry. Those get an explicit label.
 */
const KIND_LABEL: Partial<Record<TimelineEventKind, string>> = {
  task: 'Task completed',
};

/**
 * Long text is collapsed to keep the day scannable, and anything cut off gets a
 * "Show more". On native the real line count comes from a hidden, unclamped
 * copy of the text (`onTextLayout`). Web doesn't fire `onTextLayout`, so there
 * we estimate — counting line breaks as well as length, since a short
 * multi-line plan ("1. …\n2. …\n3. …") overflows just as surely as a long one.
 */
const CLAMPED_LINES = 3;
const TITLE_LINES = 2;
/** Rough characters per line in a timeline card on a phone. */
const CHARS_PER_LINE = 34;

function estimateLines(text: string | null | undefined): number {
  if (!text) return 0;
  return text
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
}

const MEASURES_TEXT = Platform.OS !== 'web';

const EMPTY_COPY: Record<EmptyDayReason, { title: string; body: string }> = {
  future: {
    title: 'Nothing here yet',
    body: 'This day hasn’t happened. Check back once the day begins.',
  },
  'no-record': {
    title: 'No attendance recorded',
    body: 'There’s no check-in for this day.',
  },
};

/** Remarks under the check-in / check-out cards (053). */
export interface TimelineRemarks {
  /** "review": owner or their manager; "answer": the person themselves. */
  mode: RemarksMode;
  /** Whose day it is. */
  personId: string;
  personName?: string | null;
}

interface DayTimelineProps {
  timeline: DayTimelineData;
  /** Optional tap-through, e.g. to open the full work log detail. */
  onPressEvent?: (event: TimelineEvent) => void;
  remarks?: TimelineRemarks;
}

/** Files attached at check-in / check-out, counted per "<workLogId>:<phase>". */
function useAttachedFileCounts(events: TimelineEvent[], enabled: boolean) {
  const ids = Array.from(new Set(events.map((e) => e.workLogId).filter(Boolean) as string[])).join(',');
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!enabled || !ids) return;
    let active = true;
    supabase
      .from('employee_documents')
      .select('work_log_id, work_phase')
      .in('work_log_id', ids.split(','))
      .eq('category', 'work')
      .then(({ data }) => {
        if (!active) return;
        const next: Record<string, number> = {};
        for (const d of data ?? []) {
          const key = `${d.work_log_id}:${d.work_phase === 'check_out' ? 'check-out' : 'check-in'}`;
          next[key] = (next[key] || 0) + 1;
        }
        setCounts(next);
      });
    return () => {
      active = false;
    };
  }, [ids, enabled]);
  return counts;
}

export function DayTimeline({ timeline, onPressEvent, remarks }: DayTimelineProps) {
  const fileCounts = useAttachedFileCounts(timeline.events, !!onPressEvent);

  if (timeline.events.length === 0) {
    const copy = EMPTY_COPY[timeline.emptyReason ?? 'no-record'];
    return (
      <View style={styles.empty}>
        <View style={styles.emptyIcon}>
          <Feather name="calendar" size={20} color={AppTheme.mute} />
        </View>
        <Text style={styles.emptyTitle}>{copy.title}</Text>
        <Text style={styles.emptyBody}>{copy.body}</Text>
      </View>
    );
  }

  return (
    <View>
      {timeline.events.map((event, index) => (
        <TimelineRow
          key={event.id}
          event={event}
          index={index}
          isLast={index === timeline.events.length - 1}
          onPress={onPressEvent}
          remarks={remarks}
          fileCount={event.workLogId ? fileCounts[`${event.workLogId}:${event.kind}`] ?? 0 : 0}
        />
      ))}
    </View>
  );
}

function TimelineRow({
  event,
  index,
  isLast,
  onPress,
  remarks,
  fileCount,
}: {
  event: TimelineEvent;
  index: number;
  isLast: boolean;
  onPress?: (event: TimelineEvent) => void;
  remarks?: TimelineRemarks;
  fileCount: number;
}) {
  const [expanded, setExpanded] = useState(false);
  // Full (unclamped) line counts, reported by the hidden measuring copies.
  const [titleLines, setTitleLines] = useState<number | null>(null);
  const [subtitleLines, setSubtitleLines] = useState<number | null>(null);
  // The chip opens just this card's photos and files, not the whole day.
  const [showAttachments, setShowAttachments] = useState(false);

  const time = event.at ? format(parseISO(event.at), 'h:mm a') : 'All day';
  const kindLabel = KIND_LABEL[event.kind];
  const fullTitleLines = titleLines ?? estimateLines(event.title);
  const fullSubtitleLines = subtitleLines ?? estimateLines(event.subtitle);
  const canExpand = fullTitleLines > TITLE_LINES || fullSubtitleLines > CLAMPED_LINES;
  // Photos and files attached to this check-in / check-out: a chip that opens them.
  const photos = event.photoCount ?? 0;
  const mediaLabel =
    onPress && (photos > 0 || fileCount > 0)
      ? [
          photos ? `${photos} photo${photos === 1 ? '' : 's'}` : null,
          fileCount ? `${fileCount} file${fileCount === 1 ? '' : 's'}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null;

  // Expanding a long note happens in place; only entries backed by a work log
  // have somewhere else to go.
  const handlePress = canExpand
    ? () => setExpanded((open) => !open)
    : onPress
      ? () => onPress(event)
      : undefined;

  return (
    <Animated.View
      entering={index < ANIMATED_ITEMS ? FadeInDown.delay(index * 55).duration(360) : undefined}
      style={styles.row}
    >
      <View style={styles.gutter}>
        <Text style={styles.time}>{time}</Text>
      </View>

      <View style={styles.railCol}>
        <View style={[styles.node, { borderColor: event.color }]}>
          <View style={[styles.nodeCore, { backgroundColor: event.color }]} />
        </View>
        {!isLast ? <View style={styles.rail} /> : null}
      </View>

      <CardShell
        onPress={handlePress}
        style={[styles.card, isLast && styles.cardLast]}
      >
        <View style={[styles.accent, { backgroundColor: event.color }]} />
        <View style={styles.cardBody}>
          <View style={styles.cardHead}>
            <View style={[styles.kindChip, { backgroundColor: event.soft }]}>
              <Feather name={KIND_ICON[event.kind]} size={12} color={event.color} />
            </View>
            <View style={styles.titleCol}>
              {kindLabel ? (
                <Text style={[styles.kindLabel, { color: event.color }]}>{kindLabel}</Text>
              ) : null}
              <Text style={styles.title} numberOfLines={expanded ? undefined : TITLE_LINES}>
                {event.title}
              </Text>
              {MEASURES_TEXT ? (
                <Text
                  style={[styles.title, styles.measure]}
                  onTextLayout={(e) => setTitleLines(e.nativeEvent.lines.length)}
                  aria-hidden
                  importantForAccessibility="no-hide-descendants"
                >
                  {event.title}
                </Text>
              ) : null}
            </View>
            {event.trailing ? (
              <Text style={styles.trailing}>{event.trailing}</Text>
            ) : null}
          </View>
          {event.subtitle ? (
            <View>
              <Text style={styles.subtitle} numberOfLines={expanded ? undefined : CLAMPED_LINES}>
                {event.subtitle}
              </Text>
              {MEASURES_TEXT ? (
                <Text
                  style={[styles.subtitle, styles.measure]}
                  onTextLayout={(e) => setSubtitleLines(e.nativeEvent.lines.length)}
                  aria-hidden
                  importantForAccessibility="no-hide-descendants"
                >
                  {event.subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}
          {canExpand ? (
            <View style={styles.moreRow}>
              <Text style={[styles.moreText, { color: event.color }]}>
                {expanded ? 'Show less' : 'Show more'}
              </Text>
              <Feather
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={event.color}
              />
            </View>
          ) : null}
          {mediaLabel && onPress ? (
            <AnimatedPressable
              scaleTo={0.97}
              style={styles.mediaLink}
              onPress={() => setShowAttachments(true)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${mediaLabel}`}
            >
              <Feather name="image" size={13} color={AppTheme.blue} />
              <Text style={styles.mediaText}>{mediaLabel}</Text>
              <Feather name="chevron-right" size={13} color={AppTheme.blue} />
            </AnimatedPressable>
          ) : null}
          {remarks && event.workLogId && (event.kind === 'check-in' || event.kind === 'check-out') ? (
            // Taps here stay here — they shouldn't also open the day's detail.
            <View onStartShouldSetResponder={() => true}>
              <WorkLogRemarks
                workLogId={event.workLogId}
                part={event.kind === 'check-in' ? 'check_in' : 'check_out'}
                mode={remarks.mode}
                personId={remarks.personId}
                personName={remarks.personName}
                date={event.date}
              />
            </View>
          ) : null}
        </View>
      </CardShell>
      {showAttachments && event.workLogId ? (
        <WorkLogAttachmentsSheet
          workLogId={event.workLogId}
          phase={event.kind === 'check-out' ? 'check_out' : 'check_in'}
          photoPaths={event.photoPaths ?? []}
          photoMeta={event.photoMeta}
          subtitle={event.date ? format(parseISO(event.date), 'EEE, d MMM yyyy') : undefined}
          onDismiss={() => setShowAttachments(false)}
        />
      ) : null}
    </Animated.View>
  );
}

/** Pressable only when the caller wants tap-through, so static rows stay inert. */
function CardShell({
  onPress,
  style,
  children,
}: {
  onPress?: () => void;
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  if (!onPress) return <View style={style}>{children}</View>;
  return (
    <AnimatedPressable scaleTo={0.98} onPress={onPress} style={style}>
      {children}
    </AnimatedPressable>
  );
}

const GUTTER_WIDTH = 62;
const RAIL_WIDTH = 22;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
  },
  gutter: {
    width: GUTTER_WIDTH,
    paddingTop: 16,
    alignItems: 'flex-end',
    paddingRight: 4,
  },
  time: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: AppTheme.inkSoft,
  },
  railCol: {
    width: RAIL_WIDTH,
    alignItems: 'center',
  },
  node: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    backgroundColor: AppTheme.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 17,
  },
  nodeCore: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  rail: {
    flex: 1,
    width: 2,
    backgroundColor: AppTheme.soft2,
    marginTop: 2,
  },
  card: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: AppTheme.card,
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 12,
    ...appSoftShadow,
  },
  cardLast: {
    marginBottom: 0,
  },
  accent: {
    width: 4,
  },
  cardBody: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    minWidth: 0,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
  },
  /** Invisible full-length copy used only to count lines. */
  measure: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
  },
  kindLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  mediaLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: AppTheme.blueSoft,
  },
  mediaText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: AppTheme.blue },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 8,
  },
  moreText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12.5,
  },
  kindChip: {
    width: 22,
    height: 22,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14.5,
    color: AppTheme.ink,
    letterSpacing: -0.2,
  },
  trailing: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
    color: AppTheme.inkSoft,
  },
  subtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: AppTheme.inkSoft,
    lineHeight: 20,
    marginTop: 6,
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 42,
    paddingHorizontal: 28,
    backgroundColor: AppTheme.card,
    borderRadius: 20,
    ...appSoftShadow,
  },
  emptyIcon: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: AppTheme.soft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16.5,
    color: AppTheme.ink,
    letterSpacing: -0.2,
  },
  emptyBody: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13.5,
    color: AppTheme.mute,
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 260,
  },
});
