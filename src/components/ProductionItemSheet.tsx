// ============================================================================
// VEBOSSO EMS — Add / edit one Production item
// One photo and one video (each from the camera or the gallery; the file
// picker on the web), a name, how many are in stock and how they are counted
// (pieces, kg or packets) and a voice note. "Move to…" sends it to another
// category or folder: pick where, and it moves. Photo and video go to Cloudinary as soon
// as they are picked; Save writes the item.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { Alert } from '../lib/alert';
import { PRODUCTION_IMAGE_PRESET, uploadBillVideo, uploadImage, videoLength, videoThumb } from '../lib/cloudinary';
import { addProductionItem, categoryPath, categoryTree, deleteProductionItem, UNIT_SHORT, UNITS, updateProductionItem } from '../lib/production';
import { saveVoiceDraft } from '../lib/voice';
import { useAuthStore } from '../store/authStore';
import { BillVideo, CloudImage, ProductionCategory, ProductionItem, StockUnit } from '../types/database';
import { ImageViewerModal } from './ImageViewerModal';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SheetFrame } from './SheetFrame';
import { VideoPlayerModal } from './VideoPlayerModal';
import { useVoiceDraft, VoiceNoteField } from './VoiceNoteField';

type Kind = 'photo' | 'video';

export function ProductionItemSheet({
  item,
  categoryId,
  categories,
  onDismiss,
  onSaved,
  onDeleted,
}: {
  /** null: a new item in `categoryId`. */
  item: ProductionItem | null;
  categoryId: string;
  /** Every category, so the item can be moved to another. */
  categories: ProductionCategory[];
  onDismiss: () => void;
  onSaved: (item: ProductionItem, isNew: boolean) => void;
  onDeleted: (id: string) => void;
}) {
  const myName = useAuthStore((s) => s.profile?.full_name ?? null);
  const myId = useAuthStore((s) => s.profile?.id ?? null);
  // The boxes keep their own text (see PaperOutlinedField); these only follow it.
  const [name, setName] = useState(item?.name ?? '');
  const [stock, setStock] = useState(item ? String(item.stock) : '');
  const [photo, setPhoto] = useState<CloudImage | null>(item?.photo ?? null);
  const [video, setVideo] = useState<BillVideo | null>(item?.video ?? null);
  const category = item?.category_id ?? categoryId;
  const [unit, setUnit] = useState<StockUnit>(item?.unit ?? 'pcs');
  const [unitOpen, setUnitOpen] = useState(false);
  // Voice note: recorded here, uploaded on Save.
  const voice = useVoiceDraft();
  // Showing the "Move to…" list instead of the form.
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState<{ kind: Kind; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<Kind | null>(null);

  const categoryName = categoryPath(categories, category);

  const pick = async (kind: Kind, source: 'library' | 'camera') => {
    setError('');
    try {
      const perm =
        source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') return setError(`Permission is needed to add a ${kind}`);
      const mediaTypes = kind === 'photo' ? 'images' : 'videos';
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes, quality: 0.8, videoMaxDuration: 120 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes, quality: 0.8 });
      if (res.canceled || !res.assets?.length) return;
      const a = res.assets[0];
      if (kind === 'photo') {
        setBusy({ kind, text: 'Uploading…' });
        const up = await uploadImage(a.uri, myName, PRODUCTION_IMAGE_PRESET);
        if (up.success) setPhoto(up.data);
        else setError(up.error);
      } else {
        setBusy({ kind, text: 'Preparing…' });
        const up = await uploadBillVideo(
          a.uri,
          { name: a.fileName, bytes: a.fileSize, duration: a.duration },
          (s) => setBusy({ kind, text: s === 'compressing' ? 'Shrinking…' : 'Uploading…' }),
          PRODUCTION_IMAGE_PRESET,
        );
        if (up.success) setVideo(up.data);
        else setError(up.error);
      }
    } catch (e: any) {
      setError(e?.message || `Could not add the ${kind}`);
    } finally {
      setBusy(null);
    }
  };

  /** Phone: camera or gallery. Web: the file picker. */
  const choose = (kind: Kind) => {
    if (Platform.OS === 'web') return void pick(kind, 'library');
    const has = kind === 'photo' ? !!photo : !!video;
    Alert.alert(has ? `Change ${kind}` : `Add ${kind}`, undefined, [
      { text: kind === 'photo' ? 'Take a photo' : 'Record a video', onPress: () => void pick(kind, 'camera') },
      { text: 'Choose from gallery', onPress: () => void pick(kind, 'library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const remove = (kind: Kind) =>
    Alert.alert(`Remove the ${kind}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => (kind === 'photo' ? setPhoto(null) : setVideo(null)) },
    ]);

  const save = async (to: string = category) => {
    setError('');
    if (!name.trim()) return setError('Enter a name');
    const count = stock.trim() === '' ? 0 : Number(stock.trim());
    if (!Number.isInteger(count) || count < 0) return setError('Stock must be a whole number, 0 or more');
    if (saving) return;
    setSaving(true);
    const draft = await voice.finish();
    if (!draft || ((draft.clip || draft.removed) && !myId)) {
      setSaving(false);
      return setError('Could not keep the recording. Please record again.');
    }
    const v = myId ? await saveVoiceDraft('stock', myId, draft, item?.voice_path) : { success: true as const, data: undefined };
    if (!v.success) {
      setSaving(false);
      return setError(`The voice note didn't upload: ${v.error}`);
    }
    const input = {
      category_id: to,
      name,
      stock: count,
      photo,
      video,
      hadVideo: !!item?.video,
      unit,
      ...(v.data ? { voice_path: v.data.voice_path, voice_ms: v.data.voice_ms } : {}),
    };
    const res = item ? await updateProductionItem(item.id, input, item.unit) : await addProductionItem(input);
    setSaving(false);
    if (!res.success) return setError(res.error);
    v.data?.done();
    onSaved(res.data, !item);
    onDismiss();
  };

  const confirmDelete = () => {
    if (!item) return;
    Alert.alert(`Delete ${item.name}?`, 'It comes off Production.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteProductionItem(item.id);
          if (!res.success) return setError(res.error);
          onDeleted(item.id);
          onDismiss();
        },
      },
    ]);
  };

  const tile = (kind: Kind) => {
    const working = busy?.kind === kind;
    const filled = kind === 'photo' ? photo : video;
    return (
      <View style={styles.tileWrap}>
        {filled ? (
          <Pressable onPress={() => setViewing(kind)} accessibilityRole="imagebutton" accessibilityLabel={kind === 'photo' ? 'Open photo' : 'Play video'}>
            <Image
              source={{ uri: kind === 'photo' ? photo!.url : videoThumb(video!, 400) }}
              style={styles.tile}
              contentFit="cover"
            />
            {kind === 'video' ? (
              <View style={styles.playWrap} pointerEvents="none">
                <View style={styles.play}>
                  <Feather name="play" size={18} color={T.white} />
                </View>
                {video!.duration ? <Text style={styles.length}>{videoLength(video!.duration)}</Text> : null}
              </View>
            ) : null}
          </Pressable>
        ) : (
          <Pressable
            style={[styles.tile, styles.empty]}
            onPress={() => choose(kind)}
            disabled={!!busy}
            accessibilityRole="button"
            accessibilityLabel={kind === 'photo' ? 'Add photo' : 'Add video'}
          >
            {working ? <ActivityIndicator color={T.inkSoft} /> : <Feather name={kind === 'photo' ? 'camera' : 'video'} size={22} color={T.inkSoft} />}
            <Text style={styles.emptyText}>{working ? busy!.text : kind === 'photo' ? 'Add photo' : 'Add video'}</Text>
          </Pressable>
        )}
        {filled ? (
          <View style={styles.tileActions}>
            <Pressable onPress={() => choose(kind)} disabled={!!busy} hitSlop={6}>
              <Text style={styles.link}>{working ? busy!.text : 'Change'}</Text>
            </Pressable>
            <Pressable onPress={() => remove(kind)} disabled={!!busy} hitSlop={6}>
              <Text style={[styles.link, { color: T.coral }]}>Remove</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  };

  if (moving && item) {
    return (
      <SheetFrame
        visible
        onDismiss={onDismiss}
        onBack={() => setMoving(false)}
        title={`Move ${item.name} to…`}
        subtitle="Pick a category or folder"
        icon="corner-up-right"
        footer={
          <Pressable style={[styles.btn, styles.cancelBtn]} onPress={() => setMoving(false)} disabled={saving}>
            <Text style={[styles.btnText, { color: T.ink }]}>Cancel</Text>
          </Pressable>
        }
      >
        {saving ? <ActivityIndicator color={T.charcoal} style={{ marginVertical: 16 }} /> : null}
        {categoryTree(categories).map(({ category: c, depth }) => {
          const here = c.id === category;
          return (
            <Pressable
              key={c.id}
              onPress={() => void save(c.id)}
              disabled={here || saving}
              style={({ pressed }) => [styles.moveRow, { paddingLeft: 12 + depth * 18 }, pressed && { backgroundColor: T.soft }]}
              accessibilityRole="button"
              accessibilityLabel={`Move to ${categoryPath(categories, c.id)}`}
            >
              <Feather name={depth ? 'folder' : 'package'} size={16} color={here ? T.mute : T.inkSoft} />
              <Text style={[styles.moveName, here && { color: T.mute }]} numberOfLines={1}>
                {c.name}
              </Text>
              {here ? <Text style={styles.moveHere}>Here now</Text> : <Feather name="chevron-right" size={16} color={T.mute} />}
            </Pressable>
          );
        })}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title={item ? item.name : 'Add item'}
      subtitle={categoryName}
      icon="package"
      footer={
        <View style={styles.actions}>
          {item ? (
            <Pressable style={[styles.btn, styles.deleteBtn]} onPress={confirmDelete} disabled={saving}>
              <Feather name="trash-2" size={15} color={T.coral} />
              <Text style={[styles.btnText, { color: T.coral }]}>Delete</Text>
            </Pressable>
          ) : null}
          <Pressable style={[styles.btn, styles.saveBtn]} onPress={() => void save()} disabled={saving || !!busy}>
            {saving ? <ActivityIndicator color={T.white} /> : <Text style={[styles.btnText, { color: T.white }]}>{item ? 'Save' : 'Add item'}</Text>}
          </Pressable>
        </View>
      }
    >
      <View style={styles.media}>
        {tile('photo')}
        {tile('video')}
      </View>

      <PaperOutlinedField label="Name" defaultValue={item?.name ?? ''} onChangeText={setName} maxLength={120} style={styles.field} />
      {/* In stock, and beside it how it is counted (pcs / kg / pkt). */}
      <View style={styles.stockRow}>
        <View style={{ flex: 1 }}>
          <PaperOutlinedField
            label="In stock"
            defaultValue={item ? String(item.stock) : ''}
            onChangeText={setStock}
            keyboardType="number-pad"
            maxLength={7}
            style={styles.field}
          />
        </View>
        {/* Opens in place (same line), so nothing below moves. */}
        {unitOpen ? (
          <View style={styles.unitChoices}>
            {UNITS.map((u) => (
              <Pressable
                key={u}
                onPress={() => {
                  setUnit(u);
                  setUnitOpen(false);
                }}
                style={[styles.unitOption, u === unit && styles.unitOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: u === unit }}
              >
                <Text style={styles.unitText}>{UNIT_SHORT[u]}</Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <Pressable
            onPress={() => setUnitOpen(true)}
            style={styles.unitBtn}
            accessibilityRole="button"
            accessibilityLabel={`Unit: ${UNIT_SHORT[unit]}`}
          >
            <Text style={styles.unitText}>{UNIT_SHORT[unit]}</Text>
            <Feather name="chevron-down" size={15} color={T.mute} />
          </Pressable>
        )}
      </View>

      <View style={styles.voice}>
        <VoiceNoteField savedPath={item?.voice_path} savedMs={item?.voice_ms} voice={voice} saving={saving} />
      </View>

      {item ? (
        <Pressable disabled={saving || voice.recorder.recording} onPress={() => setMoving(true)} style={styles.moveBtn} accessibilityRole="button">
          <Feather name="corner-up-right" size={15} color={T.ink} />
          <Text style={styles.moveBtnText}>Move to…</Text>
        </Pressable>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <ImageViewerModal uri={viewing === 'photo' && photo ? photo.url : null} title={name} onDismiss={() => setViewing(null)} />
      <VideoPlayerModal uri={viewing === 'video' && video ? video.url : null} title={name} onDismiss={() => setViewing(null)} />
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  media: { flexDirection: 'row', gap: 10 },
  tileWrap: { flex: 1 },
  tile: { width: '100%', height: 150, borderRadius: 14, backgroundColor: T.soft },
  empty: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: T.soft2, backgroundColor: T.card, alignItems: 'center', justifyContent: 'center', gap: 6 },
  emptyText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.inkSoft },
  playWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  length: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: T.white,
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  tileActions: { flexDirection: 'row', gap: 16, paddingTop: 6, paddingHorizontal: 2 },
  link: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  field: { marginTop: 8 },
  stockRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  unitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 50,
    marginTop: 14,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: T.soft2,
    backgroundColor: T.card,
  },
  unitChoices: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 50,
    marginTop: 14,
    padding: 3,
    borderRadius: 14,
    backgroundColor: T.soft2,
  },
  unitOption: { height: 44, minWidth: 42, paddingHorizontal: 8, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  unitOn: { backgroundColor: T.card },
  unitText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  voice: { marginTop: 12 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, height: 46, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  deleteBtn: { backgroundColor: T.coralSoft },
  saveBtn: { backgroundColor: T.charcoal },
  cancelBtn: { backgroundColor: T.soft },
  moveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: T.soft,
    marginTop: 12,
  },
  moveBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  moveRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingRight: 12, borderRadius: 12 },
  moveName: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 14.5, color: T.ink },
  moveHere: { fontFamily: 'Inter_500Medium', fontSize: 12, color: T.mute },
  btnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
});
