// ============================================================================
// VEBOSSO EMS — Voice notes: record and play
//   useVoiceRecorder — start / stop / cancel a recording (asks for the mic)
//   RecordingBar     — shown in place of a message box while recording
//   VoiceNote        — plays a stored voice note (signs its own link)
// ============================================================================

import { Feather } from '@expo/vector-icons';
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { clipTime, signVoiceNote, VOICE_MAX_MS, VOICE_RECORDING, VoiceClip } from '../lib/voice';

// ----------------------------------------------------------------------------

const playbackMode = () => setAudioModeAsync({
  allowsRecording: false,
  playsInSilentMode: true,
  shouldRouteThroughEarpiece: false,
});

export function useVoiceRecorder() {
  const recorder = useAudioRecorder(VOICE_RECORDING);
  const state = useAudioRecorderState(recorder, 200);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const limitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLimit = () => {
    if (limitTimer.current) clearTimeout(limitTimer.current);
    limitTimer.current = null;
  };

  // The native recorder is released by expo-audio on unmount.
  const usingMic = useRef(false);
  useEffect(() => () => {
    clearLimit();
    if (usingMic.current) void playbackMode().catch(() => {});
  }, []);

  /** @param onLimit called when the recording reaches VOICE_MAX_MS. */
  const start = async (onLimit?: () => void) => {
    setError('');
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError('Allow the microphone to record a voice message');
        return false;
      }
      usingMic.current = true;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      clearLimit();
      if (onLimit) limitTimer.current = setTimeout(onLimit, VOICE_MAX_MS);
      return true;
    } catch {
      usingMic.current = false;
      await playbackMode().catch(() => {});
      setError('Could not start recording');
      return false;
    }
  };

  /** Stops and returns the clip (null if it was too short to keep). */
  const stop = async (): Promise<VoiceClip | null> => {
    clearLimit();
    // Read the recorder itself: this may run from the limit timer, where the
    // last rendered state is stale.
    let durationMs = 0;
    try {
      durationMs = recorder.getStatus().durationMillis;
    } catch {
      durationMs = state.durationMillis;
    }
    try {
      await recorder.stop();
      const uri = recorder.uri;
      return uri && durationMs >= 700 ? { uri, durationMs: Math.round(durationMs) } : null;
    } catch {
      setError('Could not finish recording. Please try again.');
      return null;
    } finally {
      usingMic.current = false;
      await playbackMode().catch(() => {});
      setRecording(false);
    }
  };

  return {
    recording,
    durationMs: state.durationMillis,
    error,
    start,
    stop,
    cancel: async () => {
      await stop();
    },
  };
}

// ----------------------------------------------------------------------------

/** In place of the message box while recording: time, cancel, send. */
export function RecordingBar({
  durationMs,
  sending,
  onCancel,
  onSend,
}: {
  durationMs: number;
  sending?: boolean;
  onCancel: () => void;
  onSend: () => void;
}) {
  return (
    <View style={styles.bar}>
      <Pressable style={styles.barCancel} onPress={onCancel} disabled={sending} accessibilityLabel="Discard recording">
        <Feather name="trash-2" size={17} color={T.coral} />
      </Pressable>
      <View style={styles.barMiddle}>
        <View style={styles.redDot} />
        <Text style={styles.barTime}>{clipTime(durationMs)}</Text>
        <Text style={styles.barHint} numberOfLines={1}>
          {sending ? 'Sending…' : `Recording · up to ${clipTime(VOICE_MAX_MS)}`}
        </Text>
      </View>
      <Pressable style={styles.barSend} onPress={onSend} disabled={sending} accessibilityLabel="Send voice message">
        {sending ? <ActivityIndicator size="small" color={T.white} /> : <Feather name="send" size={17} color={T.white} />}
      </Pressable>
    </View>
  );
}

// ----------------------------------------------------------------------------

type VoiceNoteProps = { path: string; preview?: boolean; durationMs?: number | null; dark?: boolean };

/**
 * Plays a stored voice note. `dark` for use on a dark background.
 * Nothing is fetched until the first tap: a chat full of voice notes would
 * otherwise sign, download and hold a player for every one of them on open.
 */
export function VoiceNote(props: VoiceNoteProps) {
  // A newly saved replacement must not inherit the old player's URL or play state.
  return <VoiceNoteControl key={props.path} {...props} />;
}

function VoiceNoteControl(props: VoiceNoteProps) {
  const [attempt, setAttempt] = useState(0);
  if (attempt) {
    if (props.preview) {
      return <LoadedNote key={attempt} {...props} url={props.path} retry={() => setAttempt(n => n + 1)} />;
    }
    return <VoiceNotePlayer key={attempt} {...props} retry={() => setAttempt(n => n + 1)} />;
  }
  return (
    <NoteView dark={props.dark} icon="play" onPress={() => setAttempt(1)}
      progress={0} timeMs={props.durationMs ?? null} />
  );
}

type PlaybackProps = VoiceNoteProps & { retry: () => void };

function VoiceNotePlayer(props: PlaybackProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { path } = props;
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      active = false;
      setFailed(true);
    }, 15000);
    void signVoiceNote(path).catch(() => null).then(link => {
      clearTimeout(timer);
      if (!active) return;
      if (link) setUrl(link);
      else setFailed(true);
    });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path]);

  if (url) return <LoadedNote {...props} url={url} />;
  return (
    <NoteView dark={props.dark} icon={failed ? 'alert' : 'loading'} disabled={!failed}
      onPress={props.retry} progress={0} timeMs={props.durationMs ?? null} />
  );
}

// Create the player with a real source. Queue the first tap immediately so a
// missed "loaded" event cannot leave the player waiting forever.
function LoadedNote({ url, durationMs, dark, retry }: PlaybackProps & { url: string }) {
  const player = useAudioPlayer({ uri: url });
  const status = useAudioPlayerStatus(player);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void playbackMode().then(() => {
      if (active) player.play();
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [player]);

  useEffect(() => {
    if (status.isLoaded || failed || status.error) return;
    const timer = setTimeout(() => {
      player.pause();
      setFailed(true);
    }, 15000);
    return () => clearTimeout(timer);
  }, [player, status.isLoaded, status.error, failed]);

  useEffect(() => {
    if (status.didJustFinish) {
      player.pause();
      void player.seekTo(0).catch(() => setFailed(true));
    }
  }, [status.didJustFinish, player]);

  const totalMs = status.duration > 0 ? status.duration * 1000 : durationMs ?? 0;
  const progress = totalMs ? Math.min(1, (status.currentTime * 1000) / totalMs) : 0;
  const problem = failed || !!status.error;
  const toggle = () => {
    if (problem) return retry();
    try {
      if (status.playing) player.pause();
      else player.play();
    } catch {
      setFailed(true);
    }
  };

  return (
    <NoteView
      dark={dark}
      icon={problem ? 'alert' : !status.isLoaded ? 'loading' : status.playing ? 'pause' : 'play'}
      onPress={toggle}
      disabled={!problem && !status.isLoaded}
      progress={progress}
      timeMs={status.playing || status.currentTime > 0 ? status.currentTime * 1000 : totalMs}
    />
  );
}

function NoteView({
  dark,
  icon,
  onPress,
  disabled,
  progress,
  timeMs,
}: {
  dark?: boolean;
  icon: 'play' | 'pause' | 'loading' | 'alert';
  onPress: () => void;
  disabled?: boolean;
  progress: number;
  /** null when the length isn't known yet. */
  timeMs: number | null;
}) {
  const ink = dark ? T.white : T.ink;
  const track = dark ? 'rgba(255,255,255,0.3)' : T.soft2;
  return (
    <View style={styles.note}>
      <Pressable
        onPress={onPress}
        style={[styles.play, { backgroundColor: dark ? 'rgba(255,255,255,0.18)' : T.soft }]}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={icon === 'alert' ? 'Retry voice message' : icon === 'pause' ? 'Pause voice message' : 'Play voice message'}
      >
        {icon === 'alert' ? (
          <Feather name="refresh-cw" size={16} color={ink} />
        ) : icon === 'loading' ? (
          <ActivityIndicator size="small" color={ink} />
        ) : (
          <Feather name={icon} size={16} color={ink} />
        )}
      </Pressable>
      <View style={[styles.track, { backgroundColor: track }]}>
        <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: ink }]} />
      </View>
      <Text style={[styles.time, { color: dark ? 'rgba(255,255,255,0.8)' : T.inkSoft }]}>
        {timeMs ? clipTime(timeMs) : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  barCancel: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: T.coralSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barMiddle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    borderRadius: 22,
    backgroundColor: T.soft,
    paddingHorizontal: 14,
  },
  redDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: T.coral },
  barTime: { fontFamily: 'Inter_700Bold', fontSize: 14, color: T.ink },
  barHint: { flex: 1, fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute },
  barSend: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: T.charcoal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 200, paddingVertical: 2 },
  play: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  time: { fontFamily: 'Inter_600SemiBold', fontSize: 12, minWidth: 34, textAlign: 'right' },
});
