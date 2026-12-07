// ============================================================================
// VEBOSSO EMS — Visit photos (member home / manager dashboard)
// For someone with Venues access, once checked in: take a camera photo at each
// place visited, and add a meeting remark within 2 hours (then it locks). The
// owner sees these on the person's day map (VisitPhotoList, visitPhotoMarkers).
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { format } from 'date-fns';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T, appSoftShadow } from '../constants/theme';
import { Alert } from '../lib/alert';
import { imageThumb } from '../lib/cloudinary';
import { useHasFeature } from '../lib/featureAccess';
import { formatDuration } from '../lib/locationTrail';
import {
  fetchVisitPhotos,
  remarkState,
  photoWarnings,
  saveVisitRemark,
  VISIT_RADIUS_M,
  stampedUrl,
  stayAround,
  takeVisitPhoto,
} from '../lib/visitPhotos';
import { useAuthStore } from '../store/authStore';
import { useWorkStore } from '../store/workStore';
import { LocationPing, VisitPhoto } from '../types/database';
import { ImageViewerModal } from './ImageViewerModal';
import { MapMarker } from './LocationMap';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SheetFrame } from './SheetFrame';

const leftText = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m left` : `${min}m left`);

export function VisitPhotosShortcut() {
  const allowed = useHasFeature('venues');
  const profile = useAuthStore((s) => s.profile);
  const todayLog = useWorkStore((s) => s.todayLog);
  const [photos, setPhotos] = useState<VisitPhoto[]>([]);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const day = todayLog?.date ?? format(new Date(), 'yyyy-MM-dd');
  const userId = profile?.id;
  const load = useCallback(async () => {
    if (!userId) return;
    // Today's and, after midnight, the check-in day's photos.
    const today = format(new Date(), 'yyyy-MM-dd');
    const days = day === today ? [today] : [day, today];
    const lists = await Promise.all(days.map((d) => fetchVisitPhotos(userId, d)));
    setPhotos(lists.flatMap((r) => (r.success ? r.data : [])));
    setNow(Date.now());
  }, [userId, day]);

  useFocusEffect(
    useCallback(() => {
      if (allowed && todayLog?.check_in_time) void load();
    }, [allowed, todayLog?.check_in_time, load])
  );

  // Photos are taken on the phone, and only on a day someone checked in.
  if (Platform.OS === 'web' || !allowed || !todayLog?.check_in_time) return null;

  const pending = photos.filter((p) => remarkState(p, now).kind === 'open').length;
  const hint =
    photos.length === 0
      ? 'Take a photo at each place you visit'
      : `${photos.length} today${pending ? ` · ${pending} need${pending === 1 ? 's' : ''} a remark` : ''}`;

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Visit photos"
      >
        <View style={styles.icon}>
          <Feather name="camera" size={17} color={T.blue} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Visit photos</Text>
          <Text style={[styles.hint, pending ? { color: T.amber } : null]} numberOfLines={1}>
            {hint}
          </Text>
        </View>
        <Feather name="chevron-right" size={18} color={T.mute} />
      </Pressable>
      {open ? (
        <VisitPhotosSheet
          photos={photos}
          canTake={todayLog.status === 'working' || todayLog.status === 'pending_approval'}
          byName={profile?.full_name ?? null}
          onChanged={load}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function VisitPhotosSheet({
  photos,
  canTake,
  byName,
  onChanged,
  onDismiss,
}: {
  photos: VisitPhoto[];
  canTake: boolean;
  byName: string | null;
  onChanged: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<VisitPhoto | null>(null);
  const [viewing, setViewing] = useState<VisitPhoto | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // The time left for each remark counts down while the sheet is open.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const take = async () => {
    setBusy(true);
    const res = await takeVisitPhoto(byName);
    if (res.success && res.data) await onChanged();
    setBusy(false);
    if (!res.success) return Alert.alert('Visit photo', res.error);
    // Straight to its remark while the visit is fresh.
    if (res.data) setEditing(res.data);
  };

  if (editing) {
    return (
      <RemarkEditor
        photo={editing}
        onBack={() => setEditing(null)}
        onDismiss={onDismiss}
        onSaved={async () => {
          await onChanged();
          setEditing(null);
        }}
      />
    );
  }

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title="Visit photos"
      subtitle="Camera only · add the meeting remark within 2 hours"
      icon="camera"
      footer={
        <Pressable
          style={[styles.takeBtn, (!canTake || busy) && { opacity: 0.5 }]}
          onPress={() => void take()}
          disabled={!canTake || busy}
          accessibilityRole="button"
        >
          {busy ? (
            <ActivityIndicator color={T.white} />
          ) : (
            <>
              <Feather name="camera" size={16} color={T.white} />
              <Text style={styles.takeText}>{canTake ? 'Take photo' : 'Only while checked in'}</Text>
            </>
          )}
        </Pressable>
      }
    >
      {photos.length === 0 ? (
        <Text style={styles.empty}>No photos yet today.</Text>
      ) : (
        [...photos].reverse().map((p) => {
          const st = remarkState(p, now);
          return (
            <View key={p.id} style={styles.row}>
              <Pressable onPress={() => setViewing(p)} accessibilityLabel="Open photo">
                <Image source={{ uri: imageThumb(p.photo, 160) }} style={styles.thumb} />
              </Pressable>
              <Pressable
                style={{ flex: 1 }}
                onPress={() => st.kind !== 'missed' && setEditing(p)}
                disabled={st.kind === 'missed'}
              >
                <Text style={styles.time}>{format(new Date(p.taken_at), 'h:mm a')}</Text>
                <Text style={styles.place} numberOfLines={1}>
                  {p.address ?? `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`}
                </Text>
                {st.kind === 'done' ? (
                  <Text style={styles.remark} numberOfLines={2}>
                    {p.remark}
                  </Text>
                ) : st.kind === 'open' ? (
                  <Text style={[styles.remark, { color: T.amber }]}>Add meeting remark · {leftText(st.minutesLeft)}</Text>
                ) : (
                  <Text style={[styles.remark, { color: T.coral }]}>No meeting remark</Text>
                )}
              </Pressable>
            </View>
          );
        })
      )}
      <ImageViewerModal
        uri={viewing ? stampedUrl(viewing, byName) : null}
        onDismiss={() => setViewing(null)}
      />
    </SheetFrame>
  );
}

function RemarkEditor({
  photo,
  onBack,
  onDismiss,
  onSaved,
}: {
  photo: VisitPhoto;
  onBack: () => void;
  onDismiss: () => void;
  onSaved: () => Promise<void>;
}) {
  const [text, setText] = useState(photo.remark ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!text.trim()) return setError('Write the meeting remark');
    setSaving(true);
    const res = await saveVisitRemark(photo.id, text);
    if (!res.success) {
      setSaving(false);
      return setError(res.error);
    }
    await onSaved();
  };

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      onBack={onBack}
      title="Meeting remark"
      subtitle={`Photo at ${format(new Date(photo.taken_at), 'h:mm a')} · locks 2 hours after`}
      icon="edit-3"
      footer={
        <Pressable style={[styles.takeBtn, saving && { opacity: 0.6 }]} onPress={() => void save()} disabled={saving}>
          {saving ? <ActivityIndicator color={T.white} /> : <Text style={styles.takeText}>Save remark</Text>}
        </Pressable>
      }
    >
      <Image source={{ uri: imageThumb(photo.photo, 600) }} style={styles.preview} contentFit="cover" />
      <PaperOutlinedField
        label="Meeting remark"
        defaultValue={photo.remark ?? ''}
        onChangeText={setText}
        maxLength={1000}
        multiline
        autoFocus
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: T.card,
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 12,
    ...appSoftShadow,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: T.blueSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: 'Inter_600SemiBold', fontSize: 14.5, color: T.ink },
  hint: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  empty: { fontFamily: 'Inter_400Regular', fontSize: 13.5, color: T.mute, paddingVertical: 16, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: T.soft2,
  },
  thumb: { width: 56, height: 56, borderRadius: 10, backgroundColor: T.soft },
  time: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.ink },
  place: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.inkSoft, marginTop: 1 },
  remark: { fontFamily: 'Inter_500Medium', fontSize: 12.5, color: T.ink, marginTop: 3 },
  preview: { width: '100%', height: 180, borderRadius: 14, backgroundColor: T.soft, marginBottom: 10 },
  takeBtn: {
    height: 46,
    borderRadius: 999,
    backgroundColor: T.charcoal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  takeText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginTop: 8 },
  listSection: { marginTop: 16 },
  listLabel: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: T.mute,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  listHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  stay: { fontFamily: 'Inter_500Medium', fontSize: 11.5, color: T.mute },
  warn: { fontFamily: 'Inter_500Medium', fontSize: 12, color: T.coral, marginTop: 2 },
});

// ---------------------------------------------------------------------------
// Owner / manager: one person's photos for a day, under their day map.

export function VisitPhotoList({
  photos,
  pings,
  dayKey,
  onOpen,
}: {
  photos: VisitPhoto[];
  pings: LocationPing[];
  dayKey: string;
  /** Show the photo full screen (also opened from its pin on the map). */
  onOpen: (p: VisitPhoto) => void;
}) {
  const now = Date.now();
  if (photos.length === 0) return null;
  const at = (iso: string) => {
    const label = format(new Date(iso), 'h:mm a');
    return format(new Date(iso), 'yyyy-MM-dd') > dayKey ? `${label} (next day)` : label;
  };

  return (
    <View style={styles.listSection}>
      <Text style={styles.listLabel}>Visit photos · {photos.length}</Text>
      {photos.map((p) => {
        const stay = stayAround(p, pings);
        const warnings = photoWarnings(p, stay, now);
        const st = remarkState(p, now);
        return (
          <View key={p.id} style={styles.row}>
            <Pressable onPress={() => onOpen(p)} accessibilityLabel="Open photo">
              <Image source={{ uri: imageThumb(p.photo, 160) }} style={styles.thumb} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <View style={styles.listHead}>
                <Text style={styles.time}>{at(p.taken_at)}</Text>
                {stay.kind === 'here' ? (
                  <Text style={styles.stay}>Stayed {formatDuration(stay.minutes)}</Text>
                ) : null}
              </View>
              {stay.kind === 'here' ? (
                <Text style={styles.place}>
                  Within {VISIT_RADIUS_M} m {at(stay.from)} – {at(stay.to)}
                </Text>
              ) : null}
              <Text style={styles.place} numberOfLines={1}>
                {p.address ?? `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`}
              </Text>
              {st.kind === 'done' ? (
                <Text style={styles.remark}>{p.remark}</Text>
              ) : st.kind === 'open' ? (
                <Text style={[styles.remark, { color: T.amber }]}>Remark not added yet · {leftText(st.minutesLeft)}</Text>
              ) : null}
              {warnings.map((w) => (
                <Text key={w} style={styles.warn}>
                  {w}
                </Text>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Map pins for the photos: red when something looks wrong. A tap opens the photo. */
export function visitPhotoMarkers(photos: VisitPhoto[], pings: LocationPing[]): MapMarker[] {
  const now = Date.now();
  return photos.map((p) => ({
    id: p.id,
    lat: p.latitude,
    lng: p.longitude,
    label: 'P',
    color: photoWarnings(p, stayAround(p, pings), now).length ? T.coral : T.green,
    kind: 'stop',
  }));
}
