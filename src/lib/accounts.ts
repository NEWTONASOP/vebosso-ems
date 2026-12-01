// ============================================================================
// VEBOSSO EMS — Accounts ledger (RLS in 026, 036, 044)
// Each person keeps their own books; owners share theirs and can view
// everyone else's, without changing them.
// Balance convention everywhere: balance = credit − debit.
// Entries can carry receipt photos (private `account-receipts` bucket, 030).
// ============================================================================

import { endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import * as ImageManipulator from 'expo-image-manipulator';
import { uploadCheckoutPhoto } from '../store/workStore';
import { Account, AccountSummary, AccountTransaction, TxnKind } from '../types/database';
import { parseSupabaseError } from './errors';
import { supabase } from './supabase';

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const fail = (error: unknown): { success: false; error: string } => ({
  success: false,
  error: parseSupabaseError(error),
});

// ---------------------------------------------------------------------------
// Periods & money

/** null = all time; otherwise any date inside the month. */
export type Period = Date | null;

export function periodRange(period: Period): { from: string | null; to: string | null } {
  if (!period) return { from: null, to: null };
  return {
    from: format(startOfMonth(period), 'yyyy-MM-dd'),
    to: format(endOfMonth(period), 'yyyy-MM-dd'),
  };
}

export const periodLabel = (period: Period) => (period ? format(period, 'MMMM yyyy') : 'All time');

export const num = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** "10,000" / "1,250.50" — Indian grouping, no currency sign. */
export function money(v: number | string | null | undefined): string {
  return num(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** "₹10,000" with a leading minus for negatives. */
export function rupees(v: number | string | null | undefined): string {
  const n = num(v);
  return `${n < 0 ? '−' : ''}₹${money(Math.abs(n))}`;
}

// ---------------------------------------------------------------------------
// Search

/**
 * Does an entry match a search? Particular, category, the account's name,
 * the date ("12 Nov", "12-11-2026") or the amount ("5000" finds 5,000).
 * The same rule decides what is on screen and what is exported.
 */
export function txnMatches(
  t: Pick<AccountTransaction, 'particular' | 'category' | 'txn_date' | 'amount'>,
  search: string,
  accountName?: string | null,
): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const d = parseISO(t.txn_date);
  if ([t.particular, t.category, accountName, format(d, 'd MMM yyyy'), format(d, 'dd-MM-yyyy')].some((f) => f?.toLowerCase().includes(q)))
    return true;
  const digits = q.replace(/[,\s₹]/g, '');
  return !!digits && /^[\d.]+$/.test(digits) && String(num(t.amount)).includes(digits);
}

// ---------------------------------------------------------------------------
// Accounts

export async function fetchAccounts(): Promise<Result<Account[]>> {
  const { data, error } = await supabase.from('accounts').select('*').order('name');
  if (error) return fail(error);
  return { success: true, data: (data || []) as Account[] };
}

/** One person's books, as an owner sees them (view only, 044). */
export interface AccountBook {
  userId: string;
  name: string;
  accounts: Account[];
}

/**
 * Owner: splits every visible account into the owners' own books and each
 * person's (everyone given Accounts, even with nothing in it yet). An account
 * with no recorded creator, or one an owner made, is the owners'.
 */
export async function splitBooks(accounts: Account[]): Promise<{ mine: Account[]; people: AccountBook[] }> {
  const { data: access } = await supabase.from('feature_access').select('user_id').eq('feature', 'accounts');
  const ids = [
    ...new Set([
      ...accounts.map((a) => a.created_by),
      ...((access || []) as { user_id: string }[]).map((r) => r.user_id),
    ].filter((v): v is string => !!v)),
  ];
  const { data: profiles } = ids.length
    ? await supabase.from('profiles').select('id, full_name, role').in('id', ids)
    : { data: [] };

  const people = new Map<string, AccountBook>();
  for (const p of (profiles || []) as { id: string; full_name: string; role: string }[]) {
    if (p.role !== 'owner') people.set(p.id, { userId: p.id, name: p.full_name, accounts: [] });
  }

  const mine: Account[] = [];
  for (const a of accounts) {
    const book = a.created_by ? people.get(a.created_by) : undefined;
    if (book) book.accounts.push(a);
    else mine.push(a);
  }
  return { mine, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * Whose books an account is in, for an owner: null when it is the owners'
 * own (editable), otherwise the person's name (view only).
 */
export async function viewOnlyOwner(account: Account, myId: string | undefined): Promise<string | null> {
  if (!account.created_by || account.created_by === myId) return null;
  const { data } = await supabase.from('profiles').select('full_name, role').eq('id', account.created_by).single();
  if (!data || data.role === 'owner') return null;
  return data.full_name as string;
}

export async function fetchAccount(id: string): Promise<Result<Account>> {
  const { data, error } = await supabase.from('accounts').select('*').eq('id', id).single();
  if (error) return fail(error);
  return { success: true, data: data as Account };
}

export async function fetchSummaries(period: Period): Promise<Result<Record<string, AccountSummary>>> {
  const { from, to } = periodRange(period);
  const { data, error } = await supabase.rpc('account_summaries', { p_from: from, p_to: to });
  if (error) return fail(error);
  const map: Record<string, AccountSummary> = {};
  for (const row of (data || []) as AccountSummary[]) map[row.account_id] = row;
  return { success: true, data: map };
}

export async function createAccount(name: string, note?: string | null): Promise<Result<Account>> {
  const { data, error } = await supabase
    .from('accounts')
    .insert({ name: name.trim().slice(0, 120), note: note?.trim() || null })
    .select()
    .single();
  if (error) return fail(error);
  return { success: true, data: data as Account };
}

export async function updateAccount(id: string, name: string, note?: string | null): Promise<Result> {
  const { error } = await supabase
    .from('accounts')
    .update({ name: name.trim().slice(0, 120), note: note?.trim() || null })
    .eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/**
 * Deletes the account and every entry in it. Receipt photos are kept, so the
 * owner can restore it all from the recycle bin (056).
 */
export async function deleteAccount(id: string): Promise<Result> {
  const { error } = await supabase.from('accounts').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Entries

const PAGE = 1000;

/** Every entry for one account in the period, newest first (paged past 1000). */
export async function fetchTransactions(
  accountId: string,
  period: Period,
): Promise<Result<AccountTransaction[]>> {
  const { from, to } = periodRange(period);
  const all: AccountTransaction[] = [];
  for (let page = 0; ; page++) {
    let q = supabase
      .from('account_transactions')
      .select('*')
      .eq('account_id', accountId)
      .order('txn_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (from) q = q.gte('txn_date', from);
    if (to) q = q.lte('txn_date', to);
    const { data, error } = await q;
    if (error) return fail(error);
    all.push(...((data || []) as AccountTransaction[]));
    if (!data || data.length < PAGE) break;
  }
  return { success: true, data: all };
}

export interface TxnInput {
  txn_date: string;
  kind: TxnKind;
  amount: number;
  particular: string | null;
  /** Receipt photo paths; left out (e.g. imports) keeps what is there. */
  receipts?: string[];
  /** Left out keeps what is there; null clears it (076). */
  category?: string | null;
  /** Voice note (084); left out keeps what is there, null clears it. */
  voice_path?: string | null;
  voice_ms?: number | null;
}

/** "  salary  " → "salary"; spaces collapsed, at most 40 characters. */
export const cleanCategory = (c: string | null | undefined) => (c ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) || null;

const cleanTxn = (t: TxnInput) => ({
  txn_date: t.txn_date,
  kind: t.kind,
  amount: Math.round(t.amount * 100) / 100,
  particular: t.particular?.trim().slice(0, 500) || null,
  ...(t.receipts ? { receipts: t.receipts } : {}),
  ...(t.category !== undefined ? { category: cleanCategory(t.category) } : {}),
  ...(t.voice_path !== undefined ? { voice_path: t.voice_path, voice_ms: t.voice_ms ?? null } : {}),
});

export async function addTransaction(accountId: string, t: TxnInput): Promise<Result> {
  const { error } = await supabase.from('account_transactions').insert({ account_id: accountId, ...cleanTxn(t) });
  if (error) return fail(error);
  return { success: true, data: undefined };
}

export async function updateTransaction(id: string, t: TxnInput): Promise<Result> {
  const { error } = await supabase.from('account_transactions').update(cleanTxn(t)).eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/**
 * Removes the entry. Its saved receipts stay (the recycle bin can bring the
 * entry back); `unsaved` are photos added in this edit and never saved.
 */
export async function deleteTransaction(id: string, unsaved: string[] = []): Promise<Result> {
  const { error } = await supabase.from('account_transactions').delete().eq('id', id);
  if (error) return fail(error);
  await removeReceipts(unsaved);
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Categories (076)

export interface CategoryUse {
  category: string;
  entry_count: number;
}

/**
 * The categories in use, by name, with how many entries each has. In the given
 * accounts, or every visible one. Empty when migration 076 isn't applied yet.
 */
export async function fetchCategories(accountIds?: string[]): Promise<CategoryUse[]> {
  const { data, error } = await supabase.rpc('account_categories', { p_account_ids: accountIds ?? null });
  if (error) return [];
  return ((data || []) as CategoryUse[]).map((c) => ({ category: c.category, entry_count: Number(c.entry_count) }));
}

/** Every entry with this category in these accounts, in the period, newest first. */
export async function fetchCategoryEntries(
  accountIds: string[],
  category: string,
  period: Period,
): Promise<Result<AccountTransaction[]>> {
  if (accountIds.length === 0) return { success: true, data: [] };
  const { from, to } = periodRange(period);
  const all: AccountTransaction[] = [];
  for (let page = 0; ; page++) {
    let q = supabase
      .from('account_transactions')
      .select('*')
      .in('account_id', accountIds)
      .eq('category', category)
      .order('txn_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (from) q = q.gte('txn_date', from);
    if (to) q = q.lte('txn_date', to);
    const { data, error } = await q;
    if (error) return fail(error);
    all.push(...((data || []) as AccountTransaction[]));
    if (!data || data.length < PAGE) break;
  }
  return { success: true, data: all };
}

// ---------------------------------------------------------------------------
// Receipts

export const RECEIPTS_BUCKET = 'account-receipts';
export const MAX_RECEIPTS = 5;

/** Shrunk to 1600px wide JPEG, like bill images. Returns the stored path. */
export async function uploadReceipt(accountId: string, uri: string): Promise<Result<string>> {
  try {
    const small = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1600 } }], {
      compress: 0.7,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    const path = `${accountId}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`;
    await uploadCheckoutPhoto(path, small.uri, 'jpg', RECEIPTS_BUCKET, false, 'image/jpeg');
    return { success: true, data: path };
  } catch (err) {
    return fail(err);
  }
}

export async function removeReceipts(paths: string[]) {
  if (paths.length) await supabase.storage.from(RECEIPTS_BUCKET).remove(paths);
}

export async function signReceipts(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data } = await supabase.storage.from(RECEIPTS_BUCKET).createSignedUrls(paths, 3600);
  const out: Record<string, string> = {};
  for (const item of data || []) if (item.path && item.signedUrl) out[item.path] = item.signedUrl;
  return out;
}

/** Imports: insert many entries in chunks. Returns how many were saved. */
export async function addTransactionsBulk(
  accountId: string,
  rows: TxnInput[],
  onProgress?: (done: number) => void,
): Promise<Result<number>> {
  const CHUNK = 500;
  let done = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK).map((t) => ({ account_id: accountId, ...cleanTxn(t) }));
    const { error } = await supabase.from('account_transactions').insert(batch);
    if (error) {
      return {
        success: false,
        error: `${parseSupabaseError(error)}${done ? ` (${done} entries were saved before this)` : ''}`,
      };
    }
    done += batch.length;
    onProgress?.(done);
  }
  return { success: true, data: done };
}

// ---------------------------------------------------------------------------
// Moving entries between accounts

/**
 * Accounts the signed-in person can move entries INTO: their own books. An
 * owner shares the owners' books, and can see (but not change) other people's
 * — those are left out, since the database would refuse the move anyway.
 */
export async function fetchMoveTargets(fromAccountId: string, role: string | undefined): Promise<Result<Account[]>> {
  const res = await fetchAccounts();
  if (!res.success) return res;
  const writable = role === 'owner' ? (await splitBooks(res.data)).mine : res.data;
  return { success: true, data: writable.filter((a) => a.id !== fromAccountId) };
}

/**
 * Moves entries to another account, with their receipt photos (the photos live
 * in a folder per account, so they are moved too — otherwise deleting the old
 * account later would cut them off). An entry whose photos can't all be moved
 * stays where it was and is counted as `failed`.
 */
export async function moveTransactions(
  txns: AccountTransaction[],
  targetAccountId: string,
): Promise<Result<{ moved: number; failed: number }>> {
  let moved = 0;
  let failed = 0;
  const storage = supabase.storage.from(RECEIPTS_BUCKET);

  // No photos: one update for many.
  const plain = txns.filter((t) => !t.receipts?.length).map((t) => t.id);
  for (let i = 0; i < plain.length; i += 200) {
    const chunk = plain.slice(i, i + 200);
    const { error } = await supabase.from('account_transactions').update({ account_id: targetAccountId }).in('id', chunk);
    if (error) {
      const text = parseSupabaseError(error);
      return { success: false, error: moved ? `${text} (${moved} entries were moved before this)` : text };
    }
    moved += chunk.length;
  }

  // With photos: move the files first, then the entry.
  for (const t of txns.filter((x) => x.receipts?.length)) {
    const done: { from: string; to: string }[] = [];
    const next: string[] = [];
    let ok = true;
    for (const path of t.receipts) {
      if (path.startsWith(`${targetAccountId}/`)) {
        next.push(path);
        continue;
      }
      const to = `${targetAccountId}/${path.split('/').pop()}`;
      const { error } = await storage.move(path, to);
      if (error) {
        ok = false;
        break;
      }
      done.push({ from: path, to });
      next.push(to);
    }
    if (ok) {
      const { error } = await supabase
        .from('account_transactions')
        .update({ account_id: targetAccountId, receipts: next })
        .eq('id', t.id);
      ok = !error;
    }
    if (ok) {
      moved += 1;
    } else {
      for (const m of done) await storage.move(m.to, m.from); // put the photos back
      failed += 1;
    }
  }

  return { success: true, data: { moved, failed } };
}
