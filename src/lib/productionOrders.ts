// ============================================================================
// VEBOSSO EMS — Production orders (081)
// The owner makes an order for an event from a bill (its details, only the
// balance — no prices), adds what goes from Production and anything else as
// free text, and shares it with people (godown / production manager). They
// tick what has gone, write notes, add extra things with photos, and mark it
// sent. Production's stock goes down when the order is shared (the database
// does it; see 081).
// ============================================================================

import { format, parseISO } from 'date-fns';
import { Bill, ProductionItem, ProductionOrder, ProductionOrderLine, Profile } from '../types/database';
import { billTotals } from './bills';
import { parseSupabaseError } from './errors';
import { sendPushNotification, sendPushNotificationToRole } from './notifications';
import { supabase } from './supabase';

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const fail = (error: unknown): { success: false; error: string } => ({
  success: false,
  error: parseSupabaseError(error),
});

const opt = (v: string | null | undefined, max = 1000) => {
  const t = (v ?? '').trim().slice(0, max);
  return t ? t : null;
};

export const ORDER_STATUS_LABEL: Record<ProductionOrder['status'], string> = {
  draft: 'Draft',
  shared: 'Assigned',
  done: 'Dispatched',
};

/** The client's name, else the bill number. */
export const orderTitle = (o: Pick<ProductionOrder, 'client_name' | 'bill_number'>) =>
  o.client_name?.trim() || o.bill_number || 'New order';

// ---------------------------------------------------------------------------
// Read

/** A card in the orders list: the order, who it is for, and how far it has got. */
export interface OrderSummary extends ProductionOrder {
  people: string[];
  lineCount: number;
  checkedCount: number;
}

/**
 * The owner sees every order; anyone else only those shared with them
 * (RLS). Newest event first, then newest made.
 */
export async function fetchOrders(): Promise<Result<OrderSummary[]>> {
  const { data, error } = await supabase
    .from('production_orders')
    .select('*, production_order_people(user_id), production_order_lines(id, checked)')
    .order('function_date', { ascending: false, nullsFirst: true })
    .order('created_at', { ascending: false });
  if (error) return fail(error);
  return {
    success: true,
    data: (data || []).map((row: any) => {
      const { production_order_people: people, production_order_lines: lines, ...order } = row;
      return {
        ...(order as ProductionOrder),
        people: (people ?? []).map((p: { user_id: string }) => p.user_id),
        lineCount: (lines ?? []).length,
        checkedCount: (lines ?? []).filter((l: { checked: boolean }) => l.checked).length,
      };
    }),
  };
}

export interface OrderDetail {
  order: ProductionOrder;
  lines: ProductionOrderLine[];
  people: string[];
}

export async function fetchOrder(id: string): Promise<Result<OrderDetail>> {
  const [o, l, p] = await Promise.all([
    supabase.from('production_orders').select('*').eq('id', id).single(),
    supabase.from('production_order_lines').select('*').eq('order_id', id).order('created_at'),
    supabase.from('production_order_people').select('user_id').eq('order_id', id),
  ]);
  if (o.error) return fail(o.error);
  if (l.error) return fail(l.error);
  if (p.error) return fail(p.error);
  return {
    success: true,
    data: {
      order: o.data as ProductionOrder,
      lines: (l.data || []) as ProductionOrderLine[],
      people: (p.data || []).map((x: { user_id: string }) => x.user_id),
    },
  };
}

/** Who an order can be shared with: everyone active except the owner. */
export async function fetchOrderPeople(): Promise<Result<Pick<Profile, 'id' | 'full_name' | 'role' | 'department'>[]>> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, role, department')
    .eq('is_active', true)
    .neq('role', 'owner')
    .order('full_name');
  if (error) return fail(error);
  return { success: true, data: (data || []) as Pick<Profile, 'id' | 'full_name' | 'role' | 'department'>[] };
}

/** Orders shared with me that are not marked sent yet (for the home shortcut). */
export async function countMyOpenOrders(): Promise<{ open: number; total: number } | null> {
  const { data, error } = await supabase.from('production_orders').select('status');
  if (error) return null;
  const rows = (data || []) as { status: string }[];
  return { open: rows.filter((r) => r.status === 'shared').length, total: rows.length };
}

// ---------------------------------------------------------------------------
// The owner's side

export async function createOrder(): Promise<Result<ProductionOrder>> {
  const { data, error } = await supabase.from('production_orders').insert({}).select().single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrder };
}

/** What the bill picker loads for each bill: enough to link it in one step. */
const BILL_FOR_ORDER_COLUMNS = [
  'id', 'kind', 'status', 'number', 'client_name', 'venue', 'function_date', 'event_type', 'timing',
  'hall_floor', 'guests', 'phone', 'alt_phone', 'address', 'items', 'total', 'advance', 'balance', 'created_at',
] as const;

export type BillForOrder = Pick<Bill, (typeof BILL_FOR_ORDER_COLUMNS)[number]>;

/** Saved bills (no drafts, no trash), with what linking needs — one request. */
export async function fetchBillsForOrder(): Promise<Result<BillForOrder[]>> {
  const { data, error } = await supabase
    .from('bills')
    .select(BILL_FOR_ORDER_COLUMNS.join(','))
    .not('status', 'in', '(draft,trash)');
  if (error) return fail(error);
  return { success: true, data: (data || []) as unknown as BillForOrder[] };
}

/** The order's copy of a bill. Prices stay out; only the balance comes. */
export function billToOrderFields(bill: BillForOrder) {
  return {
    bill_id: bill.id,
    bill_number: bill.number,
    client_name: bill.client_name,
    venue: bill.venue,
    function_date: bill.function_date,
    event_type: bill.event_type,
    timing: bill.timing,
    hall_floor: bill.hall_floor,
    guests: bill.guests,
    phone: bill.phone,
    alt_phone: bill.alt_phone,
    address: bill.address,
    bill_items: (bill.items ?? []).map((i) => i.description?.trim()).filter((t): t is string => !!t),
    balance: billTotals(bill).balance,
  };
}

export async function setOrderBill(id: string, bill: BillForOrder): Promise<Result<ProductionOrder>> {
  const { data, error } = await supabase
    .from('production_orders')
    .update(billToOrderFields(bill))
    .eq('id', id)
    .select()
    .single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrder };
}

/** Things from Production, each with how many. */
export async function addStockLines(orderId: string, picks: { item: ProductionItem; qty: number }[]): Promise<Result<ProductionOrderLine[]>> {
  const rows = picks.map(({ item, qty }) => ({
    order_id: orderId,
    source: 'stock',
    item_id: item.id,
    name: item.name,
    photo: item.photo,
    qty: Math.max(1, Math.floor(qty)),
    // Only when not pieces, so orders still save before 084 is run.
    ...(item.unit && item.unit !== 'pcs' ? { unit: item.unit } : {}),
  }));
  const { data, error } = await supabase.from('production_order_lines').insert(rows).select();
  if (error) return fail(error);
  return { success: true, data: (data || []) as ProductionOrderLine[] };
}

/** Anything else, as text ("Wire — buy from the market"). */
export async function addExtraLine(
  orderId: string,
  name: string,
  qty: number | null,
  note: string,
  photo: ProductionOrderLine['photo'] = null,
): Promise<Result<ProductionOrderLine>> {
  const clean = name.trim().slice(0, 200);
  if (!clean) return { success: false, error: 'Write what it is' };
  const { data, error } = await supabase
    .from('production_order_lines')
    .insert({ order_id: orderId, source: 'extra', name: clean, qty, note: opt(note), photo })
    .select()
    .single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrderLine };
}

/** The owner changes a line: how many, the note, and (for free text) what it is. */
export async function updateLine(
  id: string,
  fields: { qty?: number | null; note?: string; name?: string; photo?: ProductionOrderLine['photo'] },
): Promise<Result<ProductionOrderLine>> {
  const patch: Record<string, unknown> = {};
  if (fields.photo !== undefined) patch.photo = fields.photo;
  if (fields.qty !== undefined) patch.qty = fields.qty;
  if (fields.note !== undefined) patch.note = opt(fields.note);
  if (fields.name !== undefined) {
    const clean = fields.name.trim().slice(0, 200);
    if (!clean) return { success: false, error: 'Write what it is' };
    patch.name = clean;
  }
  const { data, error } = await supabase.from('production_order_lines').update(patch).eq('id', id).select().single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrderLine };
}

export async function deleteLine(id: string): Promise<Result> {
  const { error } = await supabase.from('production_order_lines').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/**
 * Who the order is for. On a shared order, people newly added are told
 * straight away.
 */
export async function setOrderPeople(order: ProductionOrder, before: string[], after: string[]): Promise<Result> {
  const added = after.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !after.includes(id));
  if (removed.length) {
    const { error } = await supabase.from('production_order_people').delete().eq('order_id', order.id).in('user_id', removed);
    if (error) return fail(error);
  }
  if (added.length) {
    const { error } = await supabase
      .from('production_order_people')
      .insert(added.map((user_id) => ({ order_id: order.id, user_id })));
    if (error) return fail(error);
    if (order.status !== 'draft') notifyShared(order, added);
  }
  return { success: true, data: undefined };
}

function notifyShared(order: ProductionOrder, userIds: string[]) {
  const when = order.function_date ? ` · ${format(parseISO(order.function_date), 'd MMM')}` : '';
  for (const userId of userIds) {
    void sendPushNotification(userId, 'New order', `${orderTitle(order)}${when}`, {
      type: 'production_order',
      order_id: order.id,
    });
  }
}

/** Send it: Production's stock goes down now (081), and its people are told. */
export async function shareOrder(order: ProductionOrder, people: string[]): Promise<Result<ProductionOrder>> {
  const { data, error } = await supabase
    .from('production_orders')
    .update({ status: 'shared', shared_at: new Date().toISOString() })
    .eq('id', order.id)
    .select()
    .single();
  if (error) return fail(error);
  notifyShared(data as ProductionOrder, people);
  return { success: true, data: data as ProductionOrder };
}

/** A shared order's stock goes back to Production (081). */
export async function deleteOrder(id: string): Promise<Result> {
  const { error } = await supabase.from('production_orders').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// The other side (anyone the order is shared with; the owner can too)

export async function tickLine(id: string, checked: boolean): Promise<Result<ProductionOrderLine>> {
  const { data, error } = await supabase.rpc('production_line_tick', { p_line: id, p_checked: checked });
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrderLine };
}

export async function replyLine(id: string, reply: string): Promise<Result<ProductionOrderLine>> {
  const { data, error } = await supabase.rpc('production_line_reply', { p_line: id, p_reply: reply });
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrderLine };
}

/** Something extra going, from their side, with a photo if they took one. */
export async function addTheirLine(
  orderId: string,
  fields: { name: string; qty: number | null; photo: ProductionOrderLine['photo']; reply: string },
): Promise<Result<ProductionOrderLine>> {
  const name = fields.name.trim();
  if (!name) return { success: false, error: 'Write what it is' };
  const { data, error } = await supabase.rpc('production_line_add', {
    p_order: orderId,
    p_name: name,
    p_qty: fields.qty,
    p_photo: fields.photo,
    p_reply: fields.reply,
  });
  if (error) return fail(error);
  return { success: true, data: data as ProductionOrderLine };
}

export async function removeTheirLine(id: string): Promise<Result> {
  const { error } = await supabase.rpc('production_line_remove', { p_line: id });
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/** Everything has gone. The owner is told. */
export async function setOrderDone(order: ProductionOrder, done: boolean, isOwner: boolean): Promise<Result<ProductionOrder>> {
  const { data, error } = await supabase.rpc('production_order_set_done', { p_order: order.id, p_done: done });
  if (error) return fail(error);
  const saved = data as ProductionOrder;
  if (done && !isOwner) {
    void sendPushNotificationToRole('owner', 'Order dispatched', `${saved.done_by_name ?? 'Someone'} marked ${orderTitle(saved)} as dispatched`, {
      type: 'production_order',
      order_id: saved.id,
    });
  }
  return { success: true, data: saved };
}
