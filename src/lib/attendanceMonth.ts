// ============================================================================
// VEBOSSO EMS — One person's month of attendance, at once
// Every day of the month as a row (check-in, check-out, hours, what the day
// was, with the check-in plan and the check-out report under it), a short summary, and the same as a PDF to share or print. Built from
// the month the attendance panel has already loaded; the km per day comes
// from that month's location points, measured the same way as the day map.
// ============================================================================

import { eachDayOfInterval, endOfMonth, format, startOfMonth } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { LeaveRequest, LocationPing, WorkLog } from '../types/database';
import { leaveCovers } from './leaveDates';
import { assetDataUri } from './billPdf';
import { buildDayTrail, formatDistance } from './locationTrail';
import { supabase } from './supabase';
import { printHtmlOnWeb } from './webPrint';

export type MonthDayKind = 'present' | 'working' | 'pending' | 'rejected' | 'leave' | 'absent' | 'sunday' | 'upcoming';

export const MONTH_DAY_LABEL: Record<MonthDayKind, string> = {
  present: 'Present',
  working: 'No check-out',
  pending: 'Awaiting approval',
  rejected: 'Needs a change',
  leave: 'Leave',
  absent: 'Absent',
  sunday: 'Sunday',
  upcoming: '',
};

export interface MonthDay {
  /** "yyyy-MM-dd" */
  key: string;
  date: Date;
  kind: MonthDayKind;
  /** "9:42 AM", or null. */
  checkIn: string | null;
  checkOut: string | null;
  hours: number | null;
  /** What they planned at check-in. */
  plan: string | null;
  /** Their report at check-out. */
  report: string | null;
  /** Distance travelled that day (as on the day map), or null with no location. */
  km: number | null;
}

export interface MonthSummary {
  present: number;
  leave: number;
  absent: number;
  hours: number;
  km: number;
}

const time = (iso: string | null | undefined) => (iso ? format(new Date(iso), 'h:mm a') : null);

/**
 * Every day of `month`. A day with a check-in is worked (even if not yet
 * approved); approved leave wins over nothing. A past day with neither is
 * absent — except a Sunday, shown as Sunday. Days after `today` are left blank.
 */
export function buildMonth(
  month: Date,
  logs: WorkLog[],
  leaves: LeaveRequest[],
  today: string,
  distances: Record<string, number> = {},
) {
  const days: MonthDay[] = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }).map((date) => {
    const key = format(date, 'yyyy-MM-dd');
    const log = logs.find((l) => l.date === key) ?? null;
    const onLeave = leaves.some((l) => l.status === 'approved' && leaveCovers(l, key));
    const ended = log?.status === 'pending_checkout' || log?.status === 'done';

    let kind: MonthDayKind;
    if (log && log.status === 'rejected') kind = 'rejected';
    else if (log && log.status === 'pending_approval') kind = 'pending';
    else if (log && ended) kind = 'present';
    else if (log) kind = key < today ? 'working' : 'present';
    else if (onLeave) kind = 'leave';
    else if (key > today) kind = 'upcoming';
    else if (date.getDay() === 0) kind = 'sunday';
    else if (key === today) kind = 'upcoming';
    else kind = 'absent';

    return {
      key,
      date,
      kind,
      checkIn: time(log?.check_in_time),
      checkOut: ended ? time(log?.check_out_time) : null,
      hours: ended && log?.total_hours != null ? Number(log.total_hours) : null,
      plan: log?.check_in_plan?.trim() || null,
      report: log?.day_report?.trim() || null,
      km: distances[key] ?? null,
    };
  });

  const summary: MonthSummary = {
    present: days.filter((d) => d.kind === 'present' || d.kind === 'working' || d.kind === 'pending').length,
    leave: days.filter((d) => d.kind === 'leave').length,
    absent: days.filter((d) => d.kind === 'absent').length,
    hours: Math.round(days.reduce((sum, d) => sum + (d.hours ?? 0), 0) * 10) / 10,
    km: Math.round(days.reduce((sum, d) => sum + (d.km ?? 0), 0) * 10) / 10,
  };
  return { days, summary };
}

export const hoursText = (h: number | null) => (h == null ? '' : `${h.toFixed(1)}h`);
/** "12.4 km" / "850 m" — as on the day map; blank with no location that day. */
export const distanceText = (km: number | null) => (km == null ? '' : formatDistance(km));

const PING_COLUMNS = 'id, user_id, date, recorded_at, latitude, longitude, accuracy, battery_level';

/**
 * Km travelled on each day of the month, from the location points — each day
 * measured by the same trail maths as the day map (its "Distance"). Read in
 * pages, as a month can have more points than one request returns.
 */
export async function fetchMonthDistances(userId: string, month: Date): Promise<Record<string, number>> {
  const start = format(startOfMonth(month), 'yyyy-MM-dd');
  const end = format(endOfMonth(month), 'yyyy-MM-dd');
  const PAGE = 1000;
  const pings: LocationPing[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('location_pings')
      .select(PING_COLUMNS)
      .eq('user_id', userId)
      .gte('date', start)
      .lte('date', end)
      .order('recorded_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    pings.push(...((data || []) as unknown as LocationPing[]));
    if (!data || data.length < PAGE) break;
  }
  const byDay = new Map<string, LocationPing[]>();
  for (const p of pings) byDay.set(p.date, [...(byDay.get(p.date) ?? []), p]);
  const out: Record<string, number> = {};
  for (const [day, list] of byDay) {
    const km = buildDayTrail(list, day).totalDistanceKm;
    if (km > 0) out[day] = km;
  }
  return out;
}

// ---------------------------------------------------------------------------
// PDF

const esc = (s: string | null | undefined) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const nl = (s: string) => esc(s).replace(/\n/g, '<br/>');

function monthHtml(name: string, month: Date, days: MonthDay[], s: MonthSummary, logo: string | null) {
  const rows = days
    .map((d) => {
      const cls = d.kind === 'sunday' ? 'off' : d.kind === 'absent' ? 'absent' : d.kind === 'leave' ? 'leave' : '';
      const notes =
        d.plan || d.report
          ? `<tr class="notes"><td></td><td colspan="5"><div class="boxes">${
              d.plan ? `<div class="box"><div class="lbl">Check-in plan</div>${nl(d.plan)}</div>` : ''
            }${d.report ? `<div class="box"><div class="lbl">Check-out report</div>${nl(d.report)}</div>` : ''}</div></td></tr>`
          : '';
      return `<tr class="${cls}${notes ? ' has-notes' : ''}">
        <td>${format(d.date, 'd EEE')}</td>
        <td>${esc(d.checkIn ?? '')}</td>
        <td>${esc(d.checkOut ?? '')}</td>
        <td class="num">${esc(hoursText(d.hours))}</td>
        <td class="num">${esc(distanceText(d.km))}</td>
        <td>${esc(MONTH_DAY_LABEL[d.kind])}</td>
      </tr>${notes}`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  /* No page margin: the browser then leaves off its own date / address / page-number lines. */
  @page { size: A4; margin: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; padding: 14mm; font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0F1116; font-size: 11px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; }
  .top img { height: 34px; }
  .foot { margin-top: 14px; color: #9AA0A8; font-size: 9.5px; text-align: right; }
  h1 { font-size: 18px; margin: 0; }
  .sub { color: #6B7280; margin: 2px 0 10px; font-size: 12px; }
  .sum { display: flex; gap: 18px; margin-bottom: 12px; font-size: 12px; }
  .sum b { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  col.c-date { width: 13%; } col.c-time { width: 14%; } col.c-num { width: 11%; } col.c-day { width: 23%; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .4px; color: #6B7280; border-bottom: 1px solid #DCE1EA; padding: 5px 6px; }
  td { padding: 4px 6px; border-bottom: 1px solid #EEF0F4; }
  .num { text-align: right; }
  tr.off td { color: #9AA0A8; background: #F7F8FA; }
  tr.absent td:last-child { color: #D0304C; font-weight: 600; }
  tr.leave td:last-child { color: #6034DB; font-weight: 600; }
  tr.has-notes td { border-bottom: none; }
  tr.notes td { color: #0F1116; font-size: 10.5px; line-height: 1.4; padding-top: 0; padding-bottom: 8px; }
  .boxes { display: flex; gap: 8px; }
  .box { flex: 1; background: #F1F3F7; border-radius: 6px; padding: 5px 7px; }
  .lbl { color: #6B7280; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; margin-bottom: 2px; }
  tr { page-break-inside: avoid; }
</style></head><body>
  <div class="top">
    <div>
      <h1>${esc(name)}</h1>
      <div class="sub">Attendance · ${format(month, 'MMMM yyyy')}</div>
    </div>
    ${logo ? `<img src="${logo}" alt="VEBOSSO" />` : '<b>VEBOSSO</b>'}
  </div>
  <div class="sum">
    <div><b>${s.present}</b> present</div>
    <div><b>${s.leave}</b> leave</div>
    <div><b>${s.absent}</b> absent</div>
    <div><b>${s.hours.toFixed(1)}</b> hours</div>
    <div><b>${esc(formatDistance(s.km))}</b> travelled</div>
  </div>
  <table>
    <colgroup><col class="c-date"/><col class="c-time"/><col class="c-time"/><col class="c-num"/><col class="c-num"/><col class="c-day"/></colgroup>
    <thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th class="num">Hours</th><th class="num">Distance</th><th>Day</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="foot">VEBOSSO EMS · made ${format(new Date(), 'd MMM yyyy, h:mm a')}</div>
</body></html>`;
}

/** Phone: share the PDF (WhatsApp, Drive, print…). Web: the print dialog ("Save as PDF"). */
export async function shareMonthPdf(name: string, month: Date, days: MonthDay[], summary: MonthSummary) {
  const logo = await assetDataUri(require('../../assets/images/vebosso-logo-mark.png'));
  const html = monthHtml(name, month, days, summary, logo);
  const file = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Attendance'} - ${format(month, 'MMM yyyy')}.pdf`;
  if (Platform.OS === 'web') {
    await printHtmlOnWeb(html, file);
    return;
  }
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const named = `${FileSystem.cacheDirectory}${file}`;
  await FileSystem.deleteAsync(named, { idempotent: true });
  await FileSystem.moveAsync({ from: uri, to: named });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(named, { mimeType: 'application/pdf', dialogTitle: file, UTI: 'com.adobe.pdf' });
}
