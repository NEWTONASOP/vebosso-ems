// ============================================================================
// VEBOSSO EMS — A voice note box for a form
// Record (up to the usual limit), keep it until the form is saved, play the
// saved one, or remove it. The form uploads on Save with `saveVoiceDraft`
// (lib/voice), so nothing is stored for a form that is closed unsaved.
// Same look as the voice note on a lead's remarks.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { clipTime, VoiceDraft } from '../lib/voice';
import { RecordingBar, useVoiceRecorder, VoiceNote } from './VoiceNote';

export function VoiceNoteField({
  savedPath,
  savedMs,
  draft,
  onDraft,
}: {
  /** The voice note already saved with the record, if any. */
  savedPath: string | null | undefined;
  savedMs?: number | null;
  draft: VoiceDraft;
  onDraft: (d: VoiceDraft) => void;
}) {
  const recorder = useVoiceRecorder();
  const saved = draft.removed ? null : savedPath ?? null;
  const keep = async () => {
    const clip = await recorder.stop();
    if (clip) onDraft({ clip, removed: false });
  };

  return (
    <View>
      {recorder.recording ? (
        <RecordingBar durationMs={recorder.durationMs} onCancel={() => void recorder.cancel()} onSend={() => void keep()} />
      ) : draft.clip ? (
        <View style={styles.row}>
          <Feather name="mic" size={15} color={T.ink} />
          <Text style={styles.text}>New voice note · {clipTime(draft.clip.durationMs)} · saved with this</Text>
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
        <Pressable style={styles.recordBtn} onPress={() => void recorder.start(() => void keep())} accessibilityRole="button">
          <Feather name="mic" size={14} color={T.ink} />
          <Text style={styles.recordText}>{savedPath ? 'Record a new voice note' : 'Add a voice note'}</Text>
        </Pressable>
      )}
      {recorder.error ? <Text style={styles.error}>{recorder.error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: T.soft, borderRadius: 14, padding: 10 },
  text: { flex: 1, fontFamily: 'Inter_500Medium', fontSize: 13, color: T.ink },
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
