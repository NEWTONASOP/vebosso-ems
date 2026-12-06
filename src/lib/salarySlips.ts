// ============================================================================
// VEBOSSO EMS — Salary slips (083)
// The owner works out a month's pay for one person and keeps it as a slip:
//
//   per day   = monthly salary ÷ days the month counts as (days in the month,
//               26 or 30 — chosen on the slip)
//   unpaid    = absent days (approved leave counts as absent: it is unpaid)
//   paid days = those days − unpaid
//   earned    = per day × paid days
//   net       = earned + additions − deductions
//
// The attendance counts start from EMS (check-ins, and the person's weekly
// off days from their employee details)
// and the owner corrects them (someone worked but didn't check in…). Issuing
// shows the slip to the person, tells them, and marks the month paid with the
// net amount. The slip is a PDF to share or send on WhatsApp.
// ============================================================================

import { endOfMonth, format, getDaysInMonth, parseISO, startOfMonth } from 'date-fns';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import * as WhatsApp from '../../modules/whatsapp-share';
import { LeaveRequest, WorkLog } from '../types/database';
import { buildMonth } from './attendanceMonth';
import { assetDataUri, pickWhatsApp } from './billPdf';
import { markSalaryPaid } from './employeeRecords';
import { parseSupabaseError } from './errors';
import { sendPushNotification } from './notifications';
import { supabase } from './supabase';
import { printHtmlOnWeb } from './webPrint';

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };
const fail = (error: unknown): { success: false; error: string } => ({ success: false, error: parseSupabaseError(error) });

export type DayBasis = 'month' | '26' | '30';
export interface SlipLine {
  label: string;
  amount: number;
}

export interface SalarySlip {
  id: string;
  number: string;
  user_id: string;
  /** "yyyy-MM-01" */
  month: string;
  status: 'draft' | 'issued';
  employee_name: string | null;
  employee_code: string | null;
  department: string | null;
  joining_date: string | null;
  monthly_salary: number | string;
  day_basis: DayBasis;
  basis_days: number;
  present_days: number;
  off_days: number;
  leave_days: number;
  paid_leave_days: number;
  absent_days: number;
  unpaid_days: number;
  paid_days: number;
  per_day: number | string;
  earned: number | string;
  additions: SlipLine[];
  deductions: SlipLine[];
  net: number | string;
  note: string | null;
  issued_at: string | null;
  issued_by: string | null;
  issued_by_name: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

/** What the owner fills in on a slip. */
export interface SlipInput {
  monthly_salary: number;
  day_basis: DayBasis;
  present_days: number;
  off_days: number;
  absent_days: number;
  additions: SlipLine[];
  deductions: SlipLine[];
  note: string;
}

export const BASIS_LABEL: Record<DayBasis, string> = { month: 'Days in month', '26': '26 days', '30': '30 days' };

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (lines: SlipLine[]) => r2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0));

/** The slip's sums, from what was filled in. Paid days never go below 0. */
export function computeSlip(month: Date, i: SlipInput) {
  const basisDays = i.day_basis === 'month' ? getDaysInMonth(month) : Number(i.day_basis);
  const unpaid = i.absent_days;
  const paidDays = Math.max(0, basisDays - unpaid);
  const perDay = basisDays ? i.monthly_salary / basisDays : 0;
  const earned = Math.round(perDay * paidDays);
  const additions = sum(i.additions);
  const deductions = sum(i.deductions);
  return {
    basisDays,
    unpaidDays: unpaid,
    paidDays,
    perDay: r2(perDay),
    earned,
    additions,
    deductions,
    net: Math.round(earned + additions - deductions),
  };
}

/**
 * Attendance counts for the month from EMS, to start the slip from. A day
 * with a check-in is present; a weekly off day (from the person's employee
 * details: "Sun", "Tue"…) without one is off; any other past day without
 * one is absent — approved leave included, as leave is unpaid. Days not
 * reached yet (a slip made early) count as neither.
 */
export function attendanceFromEms(month: Date, logs: WorkLog[], leaves: LeaveRequest[], weeklyOff: string[]) {
  const today = format(new Date(), 'yyyy-MM-dd');
  const { days } = buildMonth(month, logs, leaves, today);
  const offs = new Set(weeklyOff);
  let present = 0;
  let off = 0;
  let absent = 0;
  for (const d of days) {
    if (d.kind === 'present' || d.kind === 'working' || d.kind === 'pending') present++;
    else if (d.kind === 'rejected') absent++;
    else if (offs.has(format(d.date, 'EEE'))) off++;
    else if (d.kind !== 'upcoming') absent++;
  }
  return { present_days: present, off_days: off, absent_days: absent };
}

/** The person's weekly off days ("Sun", "Tue"…) from their employee details; Sunday when none are set. */
export async function fetchWeeklyOff(userId: string): Promise<{ days: string[]; fromDetails: boolean }> {
  const { data } = await supabase.from('employee_details').select('weekly_off').eq('user_id', userId).maybeSingle();
  const days = ((data as { weekly_off?: string[] | null } | null)?.weekly_off ?? []).filter(Boolean);
  return days.length ? { days, fromDetails: true } : { days: ['Sun'], fromDetails: false };
}

export const monthRange = (month: Date) => ({
  start: format(startOfMonth(month), 'yyyy-MM-dd'),
  end: format(endOfMonth(month), 'yyyy-MM-dd'),
});

// ---------------------------------------------------------------------------
// Read / write

/** Owner: all of a person's slips. The person: only their issued ones (RLS). */
export async function fetchSlips(userId: string): Promise<Result<SalarySlip[]>> {
  const { data, error } = await supabase.from('salary_slips').select('*').eq('user_id', userId).order('month', { ascending: false });
  if (error) return fail(error);
  return { success: true, data: (data || []) as SalarySlip[] };
}

/** Name, ID, department and joining date as they are now — kept on the slip. */
async function employeeSnapshot(userId: string) {
  const [p, d] = await Promise.all([
    supabase.from('profiles').select('full_name, employee_id, department').eq('id', userId).single(),
    supabase.from('employee_details').select('joining_date').eq('user_id', userId).maybeSingle(),
  ]);
  return {
    employee_name: p.data?.full_name ?? null,
    employee_code: p.data?.employee_id ?? null,
    department: p.data?.department ?? null,
    joining_date: (d.data as { joining_date?: string | null } | null)?.joining_date ?? null,
  };
}

const cleanLines = (lines: SlipLine[]) =>
  lines
    .map((l) => ({ label: l.label.trim().slice(0, 80), amount: r2(Number(l.amount) || 0) }))
    .filter((l) => l.label && l.amount > 0);

/** Save the slip as it is (new or changed). Keeps its status; an issued slip stays issued. */
export async function saveSlip(userId: string, month: Date, input: SlipInput, existing: SalarySlip | null): Promise<Result<SalarySlip>> {
  const additions = cleanLines(input.additions);
  const deductions = cleanLines(input.deductions);
  const c = computeSlip(month, { ...input, additions, deductions });
  const row = {
    ...(existing ? {} : await employeeSnapshot(userId)),
    user_id: userId,
    month: format(startOfMonth(month), 'yyyy-MM-dd'),
    monthly_salary: input.monthly_salary,
    day_basis: input.day_basis,
    basis_days: c.basisDays,
    present_days: input.present_days,
    off_days: input.off_days,
    // Leave is part of Absent now; these stay 0.
    leave_days: 0,
    paid_leave_days: 0,
    absent_days: input.absent_days,
    unpaid_days: c.unpaidDays,
    paid_days: c.paidDays,
    per_day: c.perDay,
    earned: c.earned,
    additions,
    deductions,
    net: c.net,
    note: input.note.trim().slice(0, 1000) || null,
  };
  const q = existing
    ? supabase.from('salary_slips').update(row).eq('id', existing.id)
    : supabase.from('salary_slips').insert(row);
  const { data, error } = await q.select().single();
  if (error?.code === '23505') return { success: false, error: 'There is already a slip for this month' };
  if (error) return fail(error);
  return { success: true, data: data as SalarySlip };
}

/**
 * Issue (or issue again after a change): the person can see it and is told,
 * and the month is marked paid with the net amount.
 */
export async function issueSlip(slip: SalarySlip, owner: { id: string; name: string }): Promise<Result<SalarySlip>> {
  const again = slip.status === 'issued';
  const { data, error } = await supabase
    .from('salary_slips')
    .update({
      status: 'issued',
      issued_at: new Date().toISOString(),
      issued_by: owner.id,
      issued_by_name: owner.name,
      revision: again ? slip.revision + 1 : slip.revision,
    })
    .eq('id', slip.id)
    .select()
    .single();
  if (error) return fail(error);
  const saved = data as SalarySlip;
  const paid = await markSalaryPaid(saved.user_id, saved.month, owner.id, Number(saved.net));
  if (!paid.success) return { success: false, error: `Slip issued, but marking the month paid failed: ${paid.error}` };
  void sendPushNotification(
    saved.user_id,
    again ? 'Salary slip updated' : 'Salary slip',
    `Your ${format(parseISO(saved.month), 'MMMM yyyy')} salary slip (₹${Number(saved.net).toLocaleString('en-IN')}) is ready.`,
    { type: 'salary_slip', month: saved.month },
  );
  return { success: true, data: saved };
}

/** Only a draft can be deleted; an issued slip stays on record. */
export async function deleteDraftSlip(slip: SalarySlip): Promise<Result> {
  if (slip.status !== 'draft') return { success: false, error: 'An issued slip stays on record' };
  const { error } = await supabase.from('salary_slips').delete().eq('id', slip.id).eq('status', 'draft');
  if (error) return fail(error);
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Amount in words (Indian: thousand, lakh, crore)

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function under100(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function under1000(n: number) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? under100(rest) : ''].filter(Boolean).join(' ');
}

/** 15600 → "Rupees Fifteen Thousand Six Hundred only". */
export function rupeesInWords(amount: number) {
  let n = Math.round(Math.abs(amount));
  if (n === 0) return 'Rupees Zero only';
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${under1000(crore)} Crore`);
  if (lakh) parts.push(`${under100(lakh)} Lakh`);
  if (thousand) parts.push(`${under100(thousand)} Thousand`);
  if (n) parts.push(under1000(n));
  return `Rupees ${parts.join(' ')} only`;
}

// ---------------------------------------------------------------------------
// PDF

const esc = (s: string | null | undefined) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const inr = (n: number | string) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function slipFileName(s: SalarySlip) {
  const who = (s.employee_name ?? 'Salary slip').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 40);
  return `Salary slip - ${who} - ${format(parseISO(s.month), 'MMM yyyy')}.pdf`;
}

async function slipHtml(s: SalarySlip) {
  const logo = await assetDataUri(require('../../assets/images/vebosso-logo-mark.png'));
  const month = format(parseISO(s.month), 'MMMM yyyy');
  const info = (label: string, value: string | null | undefined) =>
    value ? `<div><span>${esc(label)}</span>${esc(value)}</div>` : '';
  const moneyRow = (label: string, amount: number | string, strong = false) =>
    `<tr${strong ? ' class="strong"' : ''}><td>${esc(label)}</td><td class="amt">${esc(inr(amount))}</td></tr>`;

  return `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  @page { size: A4; margin: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; padding: 16mm; font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0F1116; font-size: 12px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0F1116; padding-bottom: 10px; }
  .top img { height: 40px; }
  h1 { font-size: 20px; margin: 0; letter-spacing: -.2px; }
  .sub { color: #6B7280; margin-top: 2px; }
  .num { text-align: right; color: #6B7280; font-size: 11px; margin-top: 6px; }
  .info { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 14px 0; }
  .info span, h2 { display: block; color: #6B7280; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; }
  h2 { margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 6px 8px; border-bottom: 1px solid #EEF0F4; }
  .amt { text-align: right; white-space: nowrap; }
  .att td { text-align: center; border: 1px solid #E5E8EE; }
  .att .h td { background: #F1F3F7; color: #6B7280; font-size: 9.5px; font-weight: 700; text-transform: uppercase; }
  .cols { display: flex; gap: 18px; }
  .cols > div { flex: 1; }
  tr.strong td { font-weight: 700; border-top: 1px solid #DCE1EA; }
  .net { margin-top: 16px; background: #F1F3F7; border-radius: 8px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; }
  .net b { font-size: 20px; }
  .words { margin-top: 6px; font-style: italic; color: #3A4049; }
  .note { margin-top: 12px; color: #3A4049; }
  .foot { margin-top: 26px; color: #9AA0A8; font-size: 10px; display: flex; justify-content: space-between; }
</style></head><body>
  <div class="top">
    <div>
      <h1>Salary slip</h1>
      <div class="sub">${esc(month)}</div>
    </div>
    ${logo ? `<img src="${logo}" alt="VEBOSSO" />` : '<b>VEBOSSO</b>'}
  </div>
  <div class="num">${esc(s.number)}${s.revision ? ` · revised` : ''}</div>

  <div class="info">
    ${info('Name', s.employee_name)}
    ${info('Employee ID', s.employee_code)}
    ${info('Designation', s.department)}
    ${info('Joining date', s.joining_date ? format(parseISO(s.joining_date), 'd MMM yyyy') : null)}
    ${info('Monthly salary', inr(s.monthly_salary))}
    ${info('Month counted as', `${s.basis_days} days`)}
  </div>

  <h2>Attendance</h2>
  <table class="att">
    <tr class="h"><td>Present</td><td>Weekly off</td><td>Absent</td><td>Paid days</td></tr>
    <tr><td>${s.present_days}</td><td>${s.off_days}</td><td>${s.absent_days}</td><td><b>${s.paid_days}</b></td></tr>
  </table>
  <div class="note">Per day ${esc(inr(s.per_day))} (${esc(inr(s.monthly_salary))} ÷ ${s.basis_days}). Paid days = ${s.basis_days} − ${s.unpaid_days} absent.</div>

  <div class="cols">
    <div>
      <h2>Earnings</h2>
      <table>
        ${moneyRow(`Salary for ${s.paid_days} days`, s.earned)}
        ${s.additions.map((l) => moneyRow(l.label, l.amount)).join('')}
        ${moneyRow('Total earnings', Number(s.earned) + s.additions.reduce((t, l) => t + Number(l.amount), 0), true)}
      </table>
    </div>
    <div>
      <h2>Deductions</h2>
      <table>
        ${s.deductions.length ? s.deductions.map((l) => moneyRow(l.label, l.amount)).join('') : '<tr><td style="color:#9AA0A8">None</td><td></td></tr>'}
        ${moneyRow('Total deductions', s.deductions.reduce((t, l) => t + Number(l.amount), 0), true)}
      </table>
    </div>
  </div>

  <div class="net"><span>Net pay</span><b>${esc(inr(s.net))}</b></div>
  <div class="words">${esc(rupeesInWords(Number(s.net)))}</div>
  ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}

  <div class="foot">
    <span>VEBOSSO EMS · computer-generated, no signature needed</span>
    <span>${s.issued_at ? `Issued ${esc(format(new Date(s.issued_at), 'd MMM yyyy'))}${s.issued_by_name ? ` by ${esc(s.issued_by_name)}` : ''}` : 'Draft'}</span>
  </div>
</body></html>`;
}

async function slipFile(s: SalarySlip) {
  const { uri } = await Print.printToFileAsync({ html: await slipHtml(s), width: 595, height: 842 });
  const named = `${FileSystem.cacheDirectory}${slipFileName(s)}`;
  await FileSystem.deleteAsync(named, { idempotent: true });
  await FileSystem.moveAsync({ from: uri, to: named });
  return named;
}

/** Phone: the share sheet. Web: the print dialog ("Save as PDF"). */
export async function shareSlipPdf(s: SalarySlip) {
  if (Platform.OS === 'web') return printHtmlOnWeb(await slipHtml(s), slipFileName(s));
  const file = await slipFile(s);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file, { mimeType: 'application/pdf', dialogTitle: slipFileName(s), UTI: 'com.adobe.pdf' });
}

/** Phone: the slip's PDF straight into that number's WhatsApp chat. Web: the print dialog. */
export async function sendSlipOnWhatsApp(s: SalarySlip, phone: string) {
  if (Platform.OS === 'web') return printHtmlOnWeb(await slipHtml(s), slipFileName(s));
  const target = await pickWhatsApp(phone);
  if (!target) return;
  const contentUri = await FileSystem.getContentUriAsync(await slipFile(s));
  await WhatsApp.sendFile(target.app, target.to, contentUri, 'application/pdf');
}
