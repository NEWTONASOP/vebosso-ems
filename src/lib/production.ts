// ============================================================================
// VEBOSSO EMS — Production (080)
// The godown's stock as a photo catalogue: categories (Flower, Machines…) and,
// inside each, items — one photo, a name and how many are in stock. (The
// table also has a description column; the app doesn't use it.) Owner only; the database refuses everyone else (RLS).
// ============================================================================

import { BillVideo, CloudImage, ProductionCategory, ProductionItem, StockUnit } from '../types/database';
import { parseSupabaseError } from './errors';
import { supabase } from './supabase';

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const fail = (error: unknown): { success: false; error: string } => ({
  success: false,
  error: parseSupabaseError(error),
});

/** Two categories in the same folder can't share a name (any case); say so plainly. */
const nameTaken = (error: { code?: string } | null) => error?.code === '23505';

// ---------------------------------------------------------------------------
// Folders (087): a category can sit inside another.

/** The folders directly inside `parentId` (null = the top level), by name. */
export const childrenOf = (all: ProductionCategory[], parentId: string | null) =>
  all.filter((c) => (c.parent_id ?? null) === parentId).sort((a, b) => a.name.localeCompare(b.name));

/** `id` and every folder inside it, however deep. */
export function withDescendants(all: ProductionCategory[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of all) {
      if (c.parent_id && out.has(c.parent_id) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}

/** "Flower › Roses › Red" */
export function categoryPath(all: ProductionCategory[], id: string | null | undefined): string {
  const names: string[] = [];
  let cur = all.find((c) => c.id === id);
  for (let i = 0; cur && i < 20; i++) {
    names.unshift(cur.name);
    cur = all.find((c) => c.id === cur!.parent_id);
  }
  return names.join(' › ');
}

/** Every category as an indented list (top level first, each folder's contents under it). */
export function categoryTree(all: ProductionCategory[]): { category: ProductionCategory; depth: number }[] {
  const out: { category: ProductionCategory; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const c of childrenOf(all, parentId)) {
      out.push({ category: c, depth });
      if (depth < 20) walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export async function fetchProductionCategories(): Promise<Result<ProductionCategory[]>> {
  const { data, error } = await supabase.from('production_categories').select('*').order('name');
  if (error) return fail(error);
  return { success: true, data: (data || []) as ProductionCategory[] };
}

/** A new category; with `parentId`, a folder inside that one. */
export async function addProductionCategory(name: string, parentId: string | null = null): Promise<Result<ProductionCategory>> {
  const clean = name.trim().slice(0, 80);
  if (!clean) return { success: false, error: 'Enter a name' };
  const { data, error } = await supabase
    .from('production_categories')
    .insert({ name: clean, ...(parentId ? { parent_id: parentId } : {}) })
    .select()
    .single();
  if (nameTaken(error)) return { success: false, error: `There is already one called ${clean} here` };
  if (error) return fail(error);
  return { success: true, data: data as ProductionCategory };
}

export async function renameProductionCategory(id: string, name: string): Promise<Result<ProductionCategory>> {
  const clean = name.trim().slice(0, 80);
  if (!clean) return { success: false, error: 'Enter a name' };
  const { data, error } = await supabase.from('production_categories').update({ name: clean }).eq('id', id).select().single();
  if (nameTaken(error)) return { success: false, error: `There is already one called ${clean} here` };
  if (error) return fail(error);
  return { success: true, data: data as ProductionCategory };
}

/** Only an empty category (no items, no folders) can go; the database refuses otherwise. */
export async function deleteProductionCategory(id: string): Promise<Result> {
  const { error } = await supabase.from('production_categories').delete().eq('id', id);
  if (error?.code === '23503') return { success: false, error: 'Remove the folders and items in it first' };
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/** Every item, or only one category's. Newest first. */
export async function fetchProductionItems(categoryId?: string): Promise<Result<ProductionItem[]>> {
  let q = supabase.from('production_items').select('*');
  if (categoryId) q = q.eq('category_id', categoryId);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) return fail(error);
  return { success: true, data: (data || []) as ProductionItem[] };
}

export interface ProductionItemInput {
  category_id: string;
  name: string;
  stock: number;
  photo: CloudImage | null;
  video: BillVideo | null;
  /** The item had a video when the sheet opened (so clearing it is saved). */
  hadVideo?: boolean;
  unit: StockUnit;
  /** Voice note (084): left out keeps what is there; null clears it. */
  voice_path?: string | null;
  voice_ms?: number | null;
}

export const UNITS: StockUnit[] = ['pcs', 'kg', 'packet'];
/** Short, for the unit picker beside the stock box. */
export const UNIT_SHORT: Record<StockUnit, string> = { pcs: 'pcs', kg: 'kg', packet: 'pkt' };

/** "520 pcs" / "12 kg" / "1 packet" — a count with its unit (pieces when unknown). */
export function qtyText(n: number | null | undefined, unit: StockUnit | null | undefined) {
  if (n == null) return '';
  const u = unit ?? 'pcs';
  return `${n} ${u === 'packet' ? (n === 1 ? 'packet' : 'packets') : u}`;
}

function clean(input: ProductionItemInput) {
  const row: Record<string, unknown> = {
    category_id: input.category_id,
    name: input.name.trim().slice(0, 120),
    stock: Math.max(0, Math.floor(input.stock) || 0),
    photo: input.photo,
  };
  // Only sent when there is (or was) a video, so items still save before 082 is run.
  if (input.video || input.hadVideo) row.video = input.video;
  // Likewise the unit and voice note (084): pieces is the database's default.
  if (input.unit !== 'pcs') row.unit = input.unit;
  if (input.voice_path !== undefined) {
    row.voice_path = input.voice_path;
    row.voice_ms = input.voice_ms ?? null;
  }
  return row as { category_id: string; name: string; stock: number; photo: CloudImage | null; video?: BillVideo | null };
}

export async function addProductionItem(input: ProductionItemInput): Promise<Result<ProductionItem>> {
  const row = clean(input);
  if (!row.name) return { success: false, error: 'Enter a name' };
  const { data, error } = await supabase.from('production_items').insert(row).select().single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionItem };
}

export async function updateProductionItem(id: string, input: ProductionItemInput, wasUnit?: StockUnit): Promise<Result<ProductionItem>> {
  const row: Record<string, unknown> = clean(input);
  if (input.unit === 'pcs' && wasUnit && wasUnit !== 'pcs') row.unit = 'pcs';
  if (!row.name) return { success: false, error: 'Enter a name' };
  const { data, error } = await supabase.from('production_items').update(row).eq('id', id).select().single();
  if (error) return fail(error);
  return { success: true, data: data as ProductionItem };
}

/**
 * + / − on the stock. Done in the database in one step, so quick taps never
 * overwrite each other; it never goes below 0. Returns the item as saved.
 */
export async function adjustProductionStock(id: string, delta: number): Promise<Result<ProductionItem>> {
  const { data, error } = await supabase.rpc('adjust_production_stock', { p_item: id, p_delta: delta });
  if (error) return fail(error);
  return { success: true, data: data as ProductionItem };
}

/** The photo stays in Cloudinary (the app never deletes there). */
export async function deleteProductionItem(id: string): Promise<Result> {
  const { error } = await supabase.from('production_items').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}
