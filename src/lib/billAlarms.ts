// ============================================================================
// VEBOSSO EMS — Event alarms on owners' phones
// On the owner's phone, for pending events (client bills and packages with a
// function date):
//   • an ALARM on the day of the events, 11:32 AM, ringing like a clock alarm:
//     how many there are today ("Today: 3 client events · 2 package events"),
//     names under it — one per day;
//   • a plain NOTIFICATION per bill, 2 days and 1 day before, 11:32 AM, with
//     its details ("Event tomorrow · Ashima & Aditya · Wedding · Opal").
// Both are replaced with the current list whenever it is worked out again
// (app opened, Bills opened), so a changed date, a completed or trashed bill
// moves or drops them. Anyone who isn't an owner has none. Alarms: Android
// app only; notifications: the phone app.
// ============================================================================

import { addDays, format, parseISO } from 'date-fns';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as BillAlarm from '../../modules/bill-alarm';
import type { EventAlarm } from '../../modules/bill-alarm';
import { Alert } from './alert';
import { BillSummary, fetchBills } from './bills';
import { EventReminder, replaceEventReminders } from './notifications';

export const ALARM_HOUR = 11;
export const ALARM_MINUTE = 32;
/** Days before the event, for each bill's notification. */
const DAYS_BEFORE = [2, 1];

type AlarmBill = Pick<BillSummary, 'id' | 'kind' | 'status' | 'function_date' | 'client_name' | 'event_type' | 'venue'>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 client events · 2 package events" */
export function eventCounts(list: Pick<AlarmBill, 'kind'>[]) {
  const clients = list.filter((b) => b.kind === 'client').length;
  const packages = list.filter((b) => b.kind === 'package').length;
  return [clients ? plural(clients, 'client event') : '', packages ? plural(packages, 'package event') : '']
    .filter(Boolean)
    .join(' · ');
}

const isEvent = (b: AlarmBill) =>
  (b.kind === 'client' || b.kind === 'package') && b.status === 'pending' && !!b.function_date;

/** The alarms these bills should have, from now on: one on each event day, with today's counts. */
export function alarmsFor(bills: AlarmBill[], now = new Date()): EventAlarm[] {
  const byDay = new Map<string, AlarmBill[]>();
  for (const b of bills) if (isEvent(b)) byDay.set(b.function_date!, [...(byDay.get(b.function_date!) ?? []), b]);
  const out: EventAlarm[] = [];
  for (const [day, list] of byDay) {
    const at = parseISO(day);
    at.setHours(ALARM_HOUR, ALARM_MINUTE, 0, 0);
    if (at <= now) continue;
    // Who, at most 6 names: "Ashima & Aditya (Opal), Rahul (Wedding Planet) +2 more".
    const names = list.slice(0, 6).map((b) => `${b.client_name || 'No name'}${b.venue ? ` (${b.venue})` : ''}`);
    const more = list.length > 6 ? ` +${list.length - 6} more` : '';
    out.push({
      key: `${day}:today`,
      at: at.getTime(),
      title: `Today: ${eventCounts(list)}`,
      body: `${names.join(', ')}${more}`,
      // One event opens its bill; several open the app.
      billId: list.length === 1 ? list[0].id : null,
    });
  }
  return out;
}

/** Each bill's own notifications: 2 days and 1 day before, with its details. */
export function remindersFor(bills: AlarmBill[], now = new Date()): EventReminder[] {
  const out: EventReminder[] = [];
  for (const b of bills) {
    if (!isEvent(b)) continue;
    const event = parseISO(b.function_date!);
    const what = b.kind === 'package' ? 'Package event' : 'Event';
    const details = [b.client_name, b.event_type, b.venue, format(event, 'EEE, d MMM')].filter(Boolean).join(' · ');
    for (const days of DAYS_BEFORE) {
      const at = addDays(event, -days);
      at.setHours(ALARM_HOUR, ALARM_MINUTE, 0, 0);
      if (at <= now) continue;
      out.push({ at: at.getTime(), title: days === 1 ? `${what} tomorrow` : `${what} in ${days} days`, body: details, billId: b.id });
    }
  }
  return out;
}

// One at a time: two syncs started together end in the same place.
let queue: Promise<void> = Promise.resolve();

/**
 * Bring this phone's alarms up to date. Owners only; anyone else's phone is
 * cleared. Pass the bills when they are already loaded, or they are fetched.
 */
export function syncBillAlarms(role: string | undefined | null, bills?: AlarmBill[]): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  queue = queue
    .then(async () => {
      if (role !== 'owner') {
        BillAlarm.replaceAll([]);
        await replaceEventReminders([]);
        return;
      }
      let list = bills;
      if (!list) {
        const res = await fetchBills();
        if (!res.success) return; // Offline: keep what is set.
        list = res.data;
      }
      BillAlarm.replaceAll(alarmsFor(list));
      await replaceEventReminders(remindersFor(list));
    })
    .catch(() => {});
  return queue;
}

/** Signed out: no alarms or event notifications on this phone. */
export const clearBillAlarms = () => {
  if (BillAlarm.isAvailable()) BillAlarm.replaceAll([]);
  void replaceEventReminders([]);
};

/** What is missing for the alarms to ring properly, in plain words. */
export function alarmProblems(): { which: 'exactAlarms' | 'fullScreen' | 'notifications'; text: string }[] {
  const s = BillAlarm.status();
  if (!s) return [];
  const out: { which: 'exactAlarms' | 'fullScreen' | 'notifications'; text: string }[] = [];
  if (!s.notifications) out.push({ which: 'notifications', text: 'Notifications are off for this app' });
  if (!s.exactAlarms) out.push({ which: 'exactAlarms', text: '“Alarms & reminders” is not allowed' });
  if (!s.fullScreen) out.push({ which: 'fullScreen', text: 'Full-screen alerts are not allowed' });
  return out;
}

const ASKED_KEY = 'event_alarms_asked_on';
// Sent to a settings page from here: on coming back, ask for the next one
// straight away (one page per permission — Android opens one at a time).
let allowing = false;

/**
 * Owner's phone missing something the alarms need: say so, with a button to
 * the right settings page (Android has no Allow popup for these). At most
 * once a day — except straight after "Allow", to go on to the next missing
 * one. Settings → Event alarms shows it any time.
 */
export async function askForMissingAlarmPermissions(): Promise<void> {
  const problems = alarmProblems();
  if (!problems.length) {
    allowing = false;
    return;
  }
  const today = format(new Date(), 'yyyy-MM-dd');
  if (!allowing) {
    try {
      if ((await SecureStore.getItemAsync(ASKED_KEY)) === today) return;
      await SecureStore.setItemAsync(ASKED_KEY, today);
    } catch {
      // Can't remember the day: ask anyway.
    }
  }
  allowing = false;
  const time = `${ALARM_HOUR}:${String(ALARM_MINUTE).padStart(2, '0')} AM`;
  Alert.alert(
    'Allow event alarms',
    `On the day of your events this phone rings like an alarm at ${time}, saying how many there are; each bill also gets a notification 2 days and 1 day before. ` +
      `To ring properly it needs:\n\n• ${problems.map((p) => p.text).join('\n• ')}\n\n` +
      'Tap Allow and switch it on. You can also do this later in Settings → Event alarms.',
    [
      { text: 'Later', style: 'cancel' },
      {
        text: problems.length > 1 ? `Allow (1 of ${problems.length})` : 'Allow',
        onPress: () => {
          allowing = true;
          BillAlarm.openSettings(problems[0].which);
        },
      },
    ],
  );
}

/** "Tue 17 Nov, 11:32 AM" for the next alarm, or null. */
export function nextAlarmLabel(): string | null {
  const s = BillAlarm.status();
  return s?.next ? format(new Date(s.next), 'EEE d MMM, h:mm a') : null;
}
