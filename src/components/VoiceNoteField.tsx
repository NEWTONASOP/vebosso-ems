// ============================================================================
// VEBOSSO EMS — A voice note box for a form
// Record (up to the usual limit), keep it until the form is saved, play the
// saved one, or remove it. The form uploads on Save with `saveVoiceDraft`
// (lib/voice), so nothing is stored for a form that is closed unsaved.
// Same look as the voice note on a lead's remarks.
// ============================================================================

import { useRef, useState } from 'react';
import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { NO_VOICE_CHANGE, VoiceDraft } from '../lib/voice';
import { RecordingBar, useVoiceRecorder, VoiceNote } from './VoiceNote';

// Save, the recording button and the three-minute limit all wait for the
// same stop. Return the actual draft without waiting for a React render.
export function useVoiceDraft() {
  const recorder = useVoiceRecorder();
  const [draft, setDraft] = useState<VoiceDraft>(NO_VOICE_CHANGE);
  const [error, setError] = useState('');
  const starting = useRef<Promise<boolean> | null>(null);
  const finishing = useRef<Promise<VoiceDraft | null> | null>(null);
  const latest = useRef(draft);

  const change = (next: VoiceDraft) => {
    latest.current = next;
    setDraft(next);
    setError('');
  };

  const finish = (discard = false): Promise<VoiceDraft | null> => {
    if (finishing.current) return finishing.current;
    const pending = starting.current;
    if (!pending) return Promise.resolve(latest.current);
    finishing.current = (async () => {
      try {
        if (!await pending) return null;
        const clip = await recorder.stop();
        if (discard) return latest.current;
        if (!clip) {
          setError('No audio was saved. Please record for at least one second.');
          return null;
        }
        const next = { clip, removed: false };
        change(next);
        return next;
      } finally {
        starting.current = null;
        finishing.current = null;
      }
    })();
    return finishing.current;
  };

  const start = () => {
    if (starting.current || finishing.current) return;
    setError('');
    const pending = recorder.start(() => void finish());
    starting.current = pending;
    void pending.then(ok => {
      if (!ok && starting.current === pending) starting.current = null;
    });
  };

  return { recorder, draft, change, start, finish, error };
}

export function VoiceNoteField({
  savedPath, savedMs, voice, saving,
}: {
  savedPath: string | null | undefined;
  savedMs?: number | null;
  voice: ReturnType<typeof useVoiceDraft>;
  saving: boolean;
}) {
  const { recorder, draft, change: onDraft } = voice;
  const saved = draft.removed ? null : savedPath ?? null;

  return (
    <View pointerEvents={saving ? "none" : "auto"}>
      {recorder.recording ? (
        <RecordingBar durationMs={recorder.durationMs} onCancel={() => void voice.finish(true)} onSend={() => void voice.finish()} />
      ) : draft.clip ? (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <VoiceNote preview path={draft.clip.uri} durationMs={draft.clip.durationMs} />
          </View>
          <Pressable onPress={() => onDraft({ ...draft, clip: null })} hitSlop={8} accessibilityLabel="Discard the new voice note">
            <Feather name="x" size={16} color={T.inkSoft} />
          </Pressable>
        </View>
      ) : saved ? (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <VoiceNote path={saved} durationMs={savedMs} />
          </View>
          <Pressable onPress={() => onDraft({ clip: null, removed: true })} hitSlop={8} accessibilityLabel="Remove the voice note">
            <Feather name="trash-2" size={16} color={T.coral} />
          </Pressable>
        </View>
      ) : (
        // At the length limit, what was recorded is kept.
        <Pressable style={styles.recordBtn} onPress={voice.start} accessibilityRole="button">
          <Feather name="mic" size={14} color={T.ink} />
          <Text style={styles.recordText}>{savedPath ? 'Record a new voice note' : 'Add a voice note'}</Text>
        </Pressable>
      )}
      {voice.error || recorder.error ? <Text style={styles.error}>{voice.error || recorder.error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: T.soft, borderRadius: 14, padding: 10 },
  recordBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: T.soft,
  },
  recordText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginTop: 6 },
});
