// ============================================================================
// VEBOSSO EMS — Check-in Photo Timestamp & Location Helpers
// Captures device timestamp, GPS fix and place name for camera check-in
// photos, and formats them consistently for previews and full-screen overlays.
// ============================================================================

import { format } from 'date-fns';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { CheckInPhotoMeta } from '../types/database';
import { reverseGeocodeStop } from './reverseGeocode';

export type PendingPhotoMeta = Omit<CheckInPhotoMeta, 'path'>;

const GPS_TIMEOUT_MS = 10000;
const GEOCODE_TIMEOUT_MS = 4000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

async function getBrowserPosition(): Promise<{
  latitude: number;
  longitude: number;
  accuracy: number | null;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 30000 },
    );
  });
}

/**
 * Captures current timestamp + GPS coordinates + short address for a camera
 * check-in photo. Never throws — missing GPS/geocode degrades gracefully.
 */
export async function captureCameraPhotoMeta(takenAt = new Date().toISOString()): Promise<PendingPhotoMeta> {
  let latitude: number | null = null;
  let longitude: number | null = null;
  let accuracy: number | null = null;
  let mocked = false;
  let address: string | null = null;

  try {
    if (Platform.OS === 'web') {
      const fix = await getBrowserPosition();
      if (fix) {
        latitude = fix.latitude;
        longitude = fix.longitude;
        accuracy = fix.accuracy;
      }
    } else {
      let perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        perm = await Location.requestForegroundPermissionsAsync();
      }
      if (perm.status === 'granted') {
        const fix = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
          GPS_TIMEOUT_MS,
        );
        if (fix) {
          latitude = fix.coords.latitude;
          longitude = fix.coords.longitude;
          accuracy = fix.coords.accuracy ?? null;
          mocked = fix.mocked === true;
        } else {
          const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60 * 1000 });
          if (last) {
            latitude = last.coords.latitude;
            longitude = last.coords.longitude;
            accuracy = last.coords.accuracy ?? null;
            mocked = last.mocked === true;
          }
        }
      }
    }

    if (latitude != null && longitude != null) {
      address = await withTimeout(reverseGeocodeStop(latitude, longitude), GEOCODE_TIMEOUT_MS);
    }
  } catch {
    // Best effort: timestamp is still kept even if location fails.
  }

  return {
    taken_at: takenAt,
    latitude,
    longitude,
    accuracy,
    mocked,
    address,
    from_camera: true,
  };
}

export function findCheckInPhotoMeta(
  list: CheckInPhotoMeta[] | null | undefined,
  path: string | null | undefined,
  index?: number,
): CheckInPhotoMeta | null {
  if (!list || list.length === 0) return null;
  if (path) {
    const byPath = list.find((m) => m.path === path);
    if (byPath) return byPath;
  }
  if (typeof index === 'number' && index >= 0 && index < list.length) {
    return list[index];
  }
  return null;
}

export interface FormattedPhotoStamp {
  /** Compact 1-line summary for thumbnails/cards. */
  inline: string;
  /** Multi-line stamp overlay for full-screen photo viewer. */
  overlay: string;
  /** Red warning text if fake GPS was detected. */
  warning: string | null;
}

export function formatPhotoStamp(
  meta: Pick<CheckInPhotoMeta, 'taken_at' | 'latitude' | 'longitude' | 'accuracy' | 'mocked' | 'address' | 'from_camera'> | null | undefined,
): FormattedPhotoStamp | null {
  if (!meta) return null;

  let timeText = '';
  try {
    timeText = format(new Date(meta.taken_at), 'd MMM yyyy · h:mm a');
  } catch {
    timeText = meta.taken_at;
  }

  const coords =
    meta.latitude != null && meta.longitude != null
      ? `${meta.latitude.toFixed(5)}, ${meta.longitude.toFixed(5)}${meta.accuracy != null ? ` · ±${Math.round(meta.accuracy)} m` : ''}`
      : null;

  const placeLine = meta.address && coords
    ? `${meta.address} (${coords})`
    : meta.address || coords || (meta.from_camera ? 'Location unavailable' : 'From gallery');

  const compactPlace = meta.address || coords || (meta.from_camera ? 'Location unavailable' : 'Gallery');
  const overlay = [timeText, placeLine].filter(Boolean).join('\n');
  const inline = [timeText, compactPlace].filter(Boolean).join(' · ');
  const warning = meta.mocked ? 'Fake GPS app was on' : null;

  return { inline, overlay, warning };
}
