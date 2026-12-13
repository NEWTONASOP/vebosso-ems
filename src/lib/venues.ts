// ============================================================================
// VEBOSSO EMS — Venues
// People with Venues access see, edit, delete and mark "in business" only the
// venues they added; the owner sees and does everything (RLS, 024, 029, 051).
// The adder's name is filled in by the database. Venues sit under cities —
// one shared list anyone with access can add to; only the owner removes one.
// ============================================================================

import { Platform } from 'react-native';
import { BillBrand, CloudImage, Venue, VenueBrand, VenueCity, VenueContact, VenueInput } from '../types/database';
import { parseSupabaseError } from './errors';
import { sendPushNotificationToRole } from './notifications';
import { supabase } from './supabase';

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const fail = (error: unknown): { success: false; error: string } => ({
  success: false,
  error: parseSupabaseError(error),
});

const opt = (v: string | null | undefined) => {
  const t = (v ?? '').trim();
  return t ? t : null;
};

/** One person, trimmed; empty fields left out. Null when nothing was filled in. */
function cleanContact(c: VenueContact): VenueContact | null {
  const out: VenueContact = {};
  const role = opt(c.role)?.slice(0, 120);
  const name = opt(c.name)?.slice(0, 120);
  const phone = opt(c.phone)?.slice(0, 30);
  const email = opt(c.email)?.toLowerCase();
  if (role) out.role = role;
  if (name) out.name = name;
  if (phone) out.phone = phone;
  if (email) out.email = email;
  return Object.keys(out).length ? out : null;
}

/** Trim, drop empties to null, drop people with nothing filled in. */
function clean(input: VenueInput): VenueInput {
  return {
    met_on: input.met_on,
    venue_name: input.venue_name.trim(),
    location: opt(input.location),
    contacts: (input.contacts ?? []).map(cleanContact).filter((c): c is VenueContact => !!c),
    city_id: input.city_id || null,
    brand_id: input.brand_id || null,
  };
}

export const isValidEmail = (email: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

/**
 * Everyone met at a venue. Falls back to the single old-style person for a
 * venue saved before the list existed (or before migration 040 ran).
 */
export function venueContacts(v: Venue): VenueContact[] {
  if (Array.isArray(v.contacts) && v.contacts.length) return v.contacts;
  const legacy = cleanContact({ role: v.contact_role, name: v.contact_name, phone: v.contact_phone, email: v.contact_email });
  return legacy ? [legacy] : [];
}

/** A phone number as the dialler wants it: digits and a leading +. */
export const telUrl = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/**
 * A WhatsApp chat with this number. A 10-digit Indian number gets +91; a
 * number already with a country code is kept as it is.
 */
export const whatsappUrl = (phone: string) => {
  let n = phone.replace(/[^\d]/g, '');
  if (n.length === 11 && n.startsWith('0')) n = n.slice(1);
  if (n.length === 10) n = `91${n}`;
  return `https://wa.me/${n}`;
};

/**
 * One email to several people at once. On a phone: the mail app (mailto).
 * On the web: Gmail's compose window in a new tab — mailto there opens
 * whatever desktop app the computer has set up (often Outlook).
 */
export const mailtoUrl = (emails: string[]) => {
  const to = emails.map((e) => e.trim()).filter(Boolean).join(',');
  return Platform.OS === 'web'
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}`
    : `mailto:${to}`;
};

// ---------------------------------------------------------------------------
// Photos and the "in business" permission proof (065). Changing them needs
// edit rights on the venue (RLS). Each change re-reads the venue first, so two
// people adding photos at once don't wipe each other's.

type MediaField = 'photos' | 'business_proof_images';

async function currentList(id: string, field: MediaField): Promise<Result<CloudImage[]>> {
  const { data, error } = await supabase.from('venues').select(field).eq('id', id).single();
  if (error) return fail(error);
  const list = (data as Record<string, unknown>)[field];
  return { success: true, data: Array.isArray(list) ? (list as CloudImage[]) : [] };
}

async function writeList(id: string, field: MediaField, list: CloudImage[]): Promise<Result<Venue>> {
  const { data, error } = await supabase.from('venues').update({ [field]: list }).eq('id', id).select().single();
  if (error) return fail(error);
  return { success: true, data: data as Venue };
}

export async function addVenueImages(id: string, field: MediaField, added: CloudImage[]): Promise<Result<Venue>> {
  const now = await currentList(id, field);
  if (!now.success) return now;
  return writeList(id, field, [...now.data, ...added]);
}

export async function removeVenueImage(id: string, field: MediaField, publicId: string): Promise<Result<Venue>> {
  const now = await currentList(id, field);
  if (!now.success) return now;
  return writeList(id, field, now.data.filter((p) => p.public_id !== publicId));
}

/** The permission message / email, as pasted. Empty clears it. */
export async function setBusinessProof(id: string, text: string): Promise<Result<Venue>> {
  const clean = text.trim().slice(0, 10000);
  const { data, error } = await supabase
    .from('venues')
    .update({ business_proof: clean || null })
    .eq('id', id)
    .select()
    .single();
  if (error) return fail(error);
  return { success: true, data: data as Venue };
}

/** Owner only (RLS). Venues in it stay, with no city (ON DELETE SET NULL). */
export async function deleteCity(id: string): Promise<Result> {
  const { error } = await supabase.from('venue_cities').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

export async function fetchVenues(): Promise<Result<Venue[]>> {
  const { data, error } = await supabase
    .from('venues')
    .select('*')
    .order('met_on', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) return fail(error);
  return { success: true, data: (data || []) as Venue[] };
}

export async function addVenue(input: VenueInput, adderId: string, isOwner: boolean, company: BillBrand): Promise<Result> {
  const row = clean(input);
  const { error } = await supabase.from('venues').insert({ ...row, company, added_by: adderId });
  if (error) return fail(error);

  if (!isOwner) {
    const { data: me } = await supabase.from('profiles').select('full_name').eq('id', adderId).single();
    sendPushNotificationToRole(
      'owner',
      'New Venue 🏨',
      `${me?.full_name ?? 'Someone'} onboarded ${row.venue_name}${row.location ? `, ${row.location}` : ''}`,
      { type: 'venue_added' },
      [adderId],
    );
  }

  return { success: true, data: undefined };
}

/** Many venues at once (Excel import), 200 per request. One notification to the owner for the lot. */
export async function addVenues(inputs: VenueInput[], adderId: string, isOwner: boolean, company: BillBrand): Promise<Result<number>> {
  const CHUNK = 200;
  let done = 0;
  let failure = '';
  for (let i = 0; i < inputs.length; i += CHUNK) {
    const rows = inputs.slice(i, i + CHUNK).map((v) => ({ ...clean(v), company, added_by: adderId }));
    const { error } = await supabase.from('venues').insert(rows);
    if (error) {
      failure = done ? `${done} added, then: ${parseSupabaseError(error)}` : parseSupabaseError(error);
      break;
    }
    done += rows.length;
  }

  if (!isOwner && done) {
    const { data: me } = await supabase.from('profiles').select('full_name').eq('id', adderId).single();
    sendPushNotificationToRole(
      'owner',
      'New Venues 🏨',
      `${me?.full_name ?? 'Someone'} onboarded ${done} ${done === 1 ? 'venue' : 'venues'} from a file`,
      { type: 'venue_added' },
      [adderId],
    );
  }

  return failure ? { success: false, error: failure } : { success: true, data: done };
}

/** Anyone with Venues access (RLS, 043). */
export async function updateVenue(id: string, input: VenueInput): Promise<Result> {
  const { error } = await supabase.from('venues').update(clean(input)).eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

export async function fetchCities(): Promise<Result<VenueCity[]>> {
  const { data, error } = await supabase.from('venue_cities').select('*').order('name', { ascending: true });
  if (error) return fail(error);
  return { success: true, data: (data || []) as VenueCity[] };
}

export async function addCity(name: string, company: BillBrand): Promise<Result<VenueCity>> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) return { success: false, error: 'Type the city name' };
  const { data, error } = await supabase.from('venue_cities').insert({ name: clean, company }).select().single();
  if (error) {
    const text = parseSupabaseError(error);
    return { success: false, error: /duplicate|unique/i.test(text) ? `${clean} is already on the list` : text };
  }
  return { success: true, data: data as VenueCity };
}

/** Owner only (RLS). Venues in it stay, with no brand (ON DELETE SET NULL). */
export async function deleteBrand(id: string): Promise<Result> {
  const { error } = await supabase.from('venue_brands').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

export async function fetchBrands(): Promise<Result<VenueBrand[]>> {
  const { data, error } = await supabase.from('venue_brands').select('*').order('name', { ascending: true });
  if (error) return fail(error);
  return { success: true, data: (data || []) as VenueBrand[] };
}

export async function addBrand(name: string, company: BillBrand): Promise<Result<VenueBrand>> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) return { success: false, error: 'Type the brand name' };
  const { data, error } = await supabase.from('venue_brands').insert({ name: clean, company }).select().single();
  if (error) {
    const text = parseSupabaseError(error);
    return { success: false, error: /duplicate|unique/i.test(text) ? `${clean} is already on the list` : text };
  }
  return { success: true, data: data as VenueBrand };
}

/** Anyone with Venues access can mark and unmark (043). */
export async function setVenueInBusiness(id: string, value: boolean): Promise<Result> {
  const { error } = await supabase.rpc('set_venue_in_business', { p_venue_id: id, p_value: value });
  if (error) return fail(error);
  return { success: true, data: undefined };
}

/** Anyone with Venues access (RLS, 043). */
export async function deleteVenue(id: string): Promise<Result> {
  const { error } = await supabase.from('venues').delete().eq('id', id);
  if (error) return fail(error);
  return { success: true, data: undefined };
}

export async function moveVenueGroup(kind: 'city' | 'brand', id: string, from: BillBrand): Promise<Result<number>> {
  const { data, error } = await supabase.rpc('move_venue_group', { p_kind: kind, p_id: id, p_from: from });
  return error ? fail(error) : { success: true, data };
}
