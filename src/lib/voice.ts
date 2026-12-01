// ============================================================================
// VEBOSSO EMS — Voice notes
// Recorded with expo-audio, stored in the private `voice-notes` bucket
// (migration 033):  chat/<member_id>/…  for chats, task/<assignee_id>/…  for
// tasks, lead/<recorder_id>/…  for lead remarks (054), account/<account_id>/…
// for account entries and stock/<owner_id>/…  for stock items (084). Played
// back through short-lived signed links.
// ============================================================================

import { Platform } from 'react-native';
import { RecordingOptions, RecordingPresets } from 'expo-audio';
import { uploadCheckoutPhoto } from '../store/workStore';
import { parseSupabaseError } from './errors';
import { supabase } from './supabase';

export const VOICE_BUCKET = 'voice-notes';
/** Longest voice note, so files stay small. */
export const VOICE_MAX_MS = 3 * 60 * 1000;

/**
 * AAC in .m4a (plays on phones and in browsers). The stock preset on purpose:
 * overriding the sample rate, channels and bitrate recorded silence on some
 * phones, whose encoders don't handle those combinations.
 */
export const VOICE_RECORDING: RecordingOptions = RecordingPresets.HIGH_QUALITY;

export interface VoiceClip {
  uri: string;
  durationMs: number;
}

type Result<T> = { success: true; data: T } | { success: false; error: string };

/** "0:07", "2:15" */
export function clipTime(ms: number | null | undefined): string {
  const total = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * A form's voice note before Save: a new recording to upload, and/or the
 * saved one taken off. (VoiceNoteField edits it; saveVoiceDraft stores it.)
 */
export interface VoiceDraft {
  clip: VoiceClip | null;
  removed: boolean;
}

export const NO_VOICE_CHANGE: VoiceDraft = { clip: null, removed: false };

/**
 * On a form's Save: uploads a new recording (or notes a removal) and says what
 * the record should now hold. `undefined` = no change. The old file is removed
 * once replaced or taken off — call `done()` after the record itself is saved.
 */
export async function saveVoiceDraft(
  kind: 'account' | 'stock',
  folderId: string,
  draft: VoiceDraft,
  oldPath: string | null | undefined,
): Promise<Result<{ voice_path: string | null; voice_ms: number | null; done: () => void } | undefined>> {
  if (draft.clip) {
    const up = await uploadVoiceNote(kind, folderId, draft.clip);
    if (!up.success) return up;
    return { success: true, data: { voice_path: up.data, voice_ms: draft.clip.durationMs, done: () => void removeVoiceNote(oldPath) } };
  }
  if (draft.removed && oldPath) {
    return { success: true, data: { voice_path: null, voice_ms: null, done: () => void removeVoiceNote(oldPath) } };
  }
  return { success: true, data: undefined };
}

/** Upload a recorded clip; returns its path in the bucket. */
export async function uploadVoiceNote(
  kind: 'chat' | 'task' | 'lead' | 'account' | 'stock',
  personId: string,
  clip: VoiceClip,
): Promise<Result<string>> {
  try {
    // Browsers record WebM/Opus (blob: links); phones record .m4a files.
    const fromExt = clip.uri.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
    const ext = Platform.OS === 'web' || clip.uri.startsWith('blob:') ? 'webm' : fromExt === 'm4a' ? 'm4a' : fromExt || 'm4a';
    const mime = ext === 'webm' ? 'audio/webm' : ext === 'm4a' || ext === 'mp4' ? 'audio/mp4' : `audio/${ext}`;
    const path = `${kind}/${personId}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    await uploadCheckoutPhoto(path, clip.uri, ext, VOICE_BUCKET, false, mime);
    return { success: true, data: path };
  } catch (err) {
    return { success: false, error: parseSupabaseError(err) };
  }
}

/** Best effort: a voice note nobody points to any more. */
export async function removeVoiceNote(path: string | null | undefined) {
  if (path) await supabase.storage.from(VOICE_BUCKET).remove([path]).catch(() => {});
}

export async function signVoiceNote(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(VOICE_BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
