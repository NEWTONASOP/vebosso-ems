// ============================================================================
// VEBOSSO EMS — Visit photos (visit_photos)
// Proof of a visit: a camera photo (never the gallery) with where the phone was
// at that moment. The owner sees it on that person's day map, with how long
// they stayed around that spot — taken from the location trail, not from what
// the phone claims at the moment of the photo. The database fixes the time and
// locks the meeting remark 2 hours after the photo (088).
// ============================================================================

import { format } from 'date-fns';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { CLOUD_NAME, uploadImage, VENUE_IMAGE_PRESET } from './cloudinary';
import { parseSupabaseError } from './errors';
import { formatDistance, metresBetween } from './locationTrail';
import { cancelVisitRemarkReminder, scheduleVisitRemarkReminder } from './notifications';
import { reverseGeocodeStop } from './reverseGeocode';
import { supabase } from './supabase';
import { LocationPing, VisitPhoto } from '../types/database';

type Result<T> = { success: true; data: T } | { success: false; error: string };

/** Within this distance of the photo counts as "at that place". */
export const VISIT_RADIUS_M = 300;
/** The remark has to be written within this long of the photo (088). */
export const REMARK_WINDOW_MS = 2 * 60 * 60 * 1000;
/** The reminder comes this long before the remark locks. */
const REMINDER_BEFORE_MS = 15 * 60 * 1000;
/** A fix worse than this is a guess; flagged as weak GPS. */
const WEAK_GPS_M = 100;
/** The trail is checked this long either side of the photo. */
const TRAIL_WINDOW_MS = 20 * 60 * 1000;
/** Same as the day map: fixes worse than this aren't used. */
const TRAIL_MAX_ACCURACY_M = 150;
/** Phone clock this far from the server's = its time was changed. */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------
// Taking a photo

/** A fresh position, or null if the phone can't get one in time. */
async function freshFix(): Promise<Location.LocationObject | null> {
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 20000)),
    ]);
  } catch {
    return null;
  }
}

/**
 * Camera → position → upload → saved. Null data = the camera was closed
 * without a photo.
 */
export async function takeVisitPhoto(byName: string | null): Promise<Result<VisitPhoto | null>> {
  if (Platform.OS === 'web') return { success: false, error: 'Visit photos are taken in the phone app' };
  try {
    const cam = await ImagePicker.requestCameraPermissionsAsync();
    if (!cam.granted) return { success: false, error: 'Allow the camera to take visit photos' };
    const loc = await Location.requestForegroundPermissionsAsync();
    if (!loc.granted) return { success: false, error: 'Allow location to take visit photos' };
    // Wakes the GPS while the camera is open, so the fix after the photo is quick.
    void freshFix();

    const shot = await ImagePicker.launchCameraAsync({ quality: 0.8 });
    if (shot.canceled || !shot.assets?.[0]) return { success: true, data: null };
    const capturedAt = new Date().toISOString();

    const fix = await freshFix();
    if (!fix) return { success: false, error: 'Could not get your location. Turn on location and try again.' };
    const lat = fix.coords.latitude;
    const lng = fix.coords.longitude;

    const [address, up] = await Promise.all([
      reverseGeocodeStop(lat, lng),
      uploadImage(shot.assets[0].uri, byName, VENUE_IMAGE_PRESET),
    ]);
    if (!up.success) return up;

    const { data, error } = await supabase
      .from('visit_photos')
      .insert({
        captured_at: capturedAt,
        latitude: lat,
        longitude: lng,
        accuracy: fix.coords.accuracy ?? null,
        mocked: fix.mocked === true,
        address,
        photo: up.data,
      })
      .select('*')
      .single();
    if (error) return { success: false, error: parseSupabaseError(error) };
    const row = data as VisitPhoto;
    void scheduleVisitRemarkReminder(row.id, Date.parse(row.taken_at) + REMARK_WINDOW_MS - REMINDER_BEFORE_MS);
    return { success: true, data: row };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Could not save the photo' };
  }
}

export async function fetchVisitPhotos(userId: string, date: string): Promise<Result<VisitPhoto[]>> {
  const { data, error } = await supabase
    .from('visit_photos')
    .select('*')
    .eq('user_id', userId)
    .eq('date', date)
    .order('taken_at', { ascending: true });
  if (error) return { success: false, error: parseSupabaseError(error) };
  return { success: true, data: (data || []) as VisitPhoto[] };
}

export async function saveVisitRemark(id: string, remark: string): Promise<Result<VisitPhoto>> {
  const { data, error } = await supabase
    .from('visit_photos')
    .update({ remark: remark.trim() || null })
    .eq('id', id)
    .select('*')
    .single();
  if (error) return { success: false, error: parseSupabaseError(error) };
  const row = data as VisitPhoto;
  if (row.remark) void cancelVisitRemarkReminder(id);
  return { success: true, data: row };
}

// ---------------------------------------------------------------------------
// Reading a photo

export type RemarkState = { kind: 'done' } | { kind: 'open'; minutesLeft: number } | { kind: 'missed' };

export function remarkState(p: Pick<VisitPhoto, 'remark' | 'taken_at'>, now = Date.now()): RemarkState {
  if (p.remark) return { kind: 'done' };
  const left = Date.parse(p.taken_at) + REMARK_WINDOW_MS - now;
  return left > 0 ? { kind: 'open', minutesLeft: Math.ceil(left / 60000) } : { kind: 'missed' };
}

export type SiteStay =
  /** The trail was within 300 m from `from` to `to`. */
  | { kind: 'here'; from: string; to: string; minutes: number }
  /** The trail around that time was somewhere else, at least this far. */
  | { kind: 'away'; metres: number }
  /** Nothing recorded around that time. */
  | { kind: 'none' };

/**
 * How long they were around the photo's spot, from the day's trail: the run of
 * fixes within 300 m that includes the photo's time.
 */
export function stayAround(p: Pick<VisitPhoto, 'latitude' | 'longitude' | 'taken_at'>, pings: LocationPing[]): SiteStay {
  const at = Date.parse(p.taken_at);
  const spot = { lat: p.latitude, lng: p.longitude };
  const pts = pings
    .filter((x) => x.accuracy == null || x.accuracy <= TRAIL_MAX_ACCURACY_M)
    .map((x) => ({ at: Date.parse(x.recorded_at), d: metresBetween(spot, { lat: x.latitude, lng: x.longitude }) }))
    .sort((a, b) => a.at - b.at);
  const near = pts.filter((x) => Math.abs(x.at - at) <= TRAIL_WINDOW_MS);
  if (near.length === 0) return { kind: 'none' };
  const inside = near.filter((x) => x.d <= VISIT_RADIUS_M);
  if (inside.length === 0) return { kind: 'away', metres: Math.round(Math.min(...near.map((x) => x.d))) };

  // Start from the fix inside closest to the photo, and widen both ways while
  // the trail stays within the radius.
  const anchor = inside.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a));
  let lo = pts.indexOf(anchor);
  let hi = lo;
  while (lo > 0 && pts[lo - 1].d <= VISIT_RADIUS_M) lo--;
  while (hi < pts.length - 1 && pts[hi + 1].d <= VISIT_RADIUS_M) hi++;
  const from = Math.min(pts[lo].at, at);
  const to = Math.max(pts[hi].at, at);
  return {
    kind: 'here',
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    minutes: Math.round((to - from) / 60000),
  };
}

/** What looks wrong about a photo, in plain words (shown in red). */
export function photoWarnings(p: VisitPhoto, stay: SiteStay, now = Date.now()): string[] {
  const out: string[] = [];
  if (p.mocked) out.push('Fake GPS app was on');
  if (stay.kind === 'away') out.push(`Location trail was ${formatDistance(stay.metres / 1000)} away at this time`);
  if (stay.kind === 'none') out.push('No location trail around this time');
  if (p.accuracy != null && p.accuracy > WEAK_GPS_M) out.push(`Weak GPS (±${Math.round(p.accuracy)} m)`);
  if (p.captured_at && Math.abs(Date.parse(p.captured_at) - Date.parse(p.taken_at)) > CLOCK_SKEW_MS) {
    out.push('Phone time was wrong');
  }
  if (remarkState(p, now).kind === 'missed') out.push('No meeting remark');
  return out;
}

/** Cloudinary text: commas and slashes need escaping twice. */
const stampText = (s: string) => encodeURIComponent(s).replace(/%2C/g, '%252C').replace(/%2F/g, '%252F');

/**
 * The photo with date, time, position, address and name printed on it —
 * drawn by Cloudinary from what the database recorded, so the phone can't
 * change what's printed.
 */
export function stampedUrl(p: VisitPhoto, byName?: string | null): string {
  const lines = [
    format(new Date(p.taken_at), 'd MMM yyyy, EEE · h:mm a'),
    `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}${p.accuracy != null ? ` · ±${Math.round(p.accuracy)} m` : ''}`,
    p.address ? (p.address.length > 60 ? `${p.address.slice(0, 59)}…` : p.address) : null,
    byName || p.photo.added_by_name || null,
  ].filter(Boolean) as string[];
  const text = lines.map(stampText).join('%0A');
  return (
    `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/w_1200,c_limit/` +
    `l_text:Arial_42_bold:${text},co_white,b_rgb:00000099/fl_layer_apply,g_south_west,x_32,y_32/` +
    p.photo.public_id
  );
}
