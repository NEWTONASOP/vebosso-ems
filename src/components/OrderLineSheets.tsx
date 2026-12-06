// ============================================================================
// VEBOSSO EMS — Small sheets on an order's lines
//   OwnerLineSheet  owner: change how many / the note (and, for free text, what
//                   it is), or remove the line; with no line, add free text
//   TheirLineSheet  the people it is shared with: add something extra going,
//                   with a photo
//   ReplySheet      their note on a line ("only 50 here, buy 50")
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';
import { Alert } from '../lib/alert';
import { PRODUCTION_IMAGE_PRESET, uploadImage } from '../lib/cloudinary';
import { useAuthStore } from '../store/authStore';
import { CloudImage, ProductionOrderLine } from '../types/database';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SheetFrame } from './SheetFrame';

/** "" → null; anything else must be a whole number (0 or more). */
function readQty(text: string, required: boolean): { ok: true; qty: number | null } | { ok: false; error: string } {
  const t = text.trim();
  if (!t) return required ? { ok: false, error: 'Enter a quantity' } : { ok: true, qty: null };
  if (!/^\d+$/.test(t)) return { ok: false, error: 'Quantity must be a whole number' };
  const n = Number(t);
  if (required && n < 1) return { ok: false, error: 'At least 1' };
  return { ok: true, qty: n };
}

function Actions({ onRemove, onSave, saving, saveLabel }: { onRemove?: () => void; onSave: () => void; saving: boolean; saveLabel: string }) {
  return (
    <View style={styles.actions}>
      {onRemove ? (
        <Pressable style={[styles.btn, styles.removeBtn]} onPress={onRemove} disabled={saving}>
          <Feather name="trash-2" size={15} color={T.coral} />
          <Text style={[styles.btnText, { color: T.coral }]}>Remove</Text>
        </Pressable>
      ) : null}
      <Pressable style={[styles.btn, styles.saveBtn]} onPress={onSave} disabled={saving}>
        {saving ? <ActivityIndicator color={T.white} /> : <Text style={[styles.btnText, { color: T.white }]}>{saveLabel}</Text>}
      </Pressable>
    </View>
  );
}

/**
 * A line's photo: tap to add (camera or gallery; the file picker on the web)
 * or to change it, × to take it off. Sent to Cloudinary as soon as it is picked.
 */
function LinePhoto({
  photo,
  onChange,
  onBusy,
  onError,
}: {
  photo: CloudImage | null;
  onChange: (p: CloudImage | null) => void;
  onBusy: (b: boolean) => void;
  onError: (m: string) => void;
}) {
  const myName = useAuthStore((s) => s.profile?.full_name ?? null);
  const [uploading, setUploading] = useState(false);

  const pick = async (source: 'library' | 'camera') => {
    onError('');
    try {
      const perm =
        source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') return onError('Permission is needed to add a photo');
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8 });
      if (res.canceled || !res.assets?.length) return;
      setUploading(true);
      onBusy(true);
      const up = await uploadImage(res.assets[0].uri, myName, PRODUCTION_IMAGE_PRESET);
      if (up.success) onChange(up.data);
      else onError(up.error);
    } catch (e: any) {
      onError(e?.message || 'Could not add the photo');
    } finally {
      setUploading(false);
      onBusy(false);
    }
  };

  const choose = () => {
    if (Platform.OS === 'web') return void pick('library');
    Alert.alert(photo ? 'Change photo' : 'Add photo', undefined, [
      { text: 'Take a photo', onPress: () => void pick('camera') },
      { text: 'Choose from gallery', onPress: () => void pick('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return photo ? (
    <View>
      <Pressable onPress={choose} disabled={uploading} accessibilityRole="imagebutton" accessibilityLabel="Change photo">
        <Image source={{ uri: photo.url }} style={styles.photo} contentFit="cover" />
      </Pressable>
      <Pressable style={styles.photoX} onPress={() => onChange(null)} hitSlop={6} accessibilityLabel="Remove photo">
        <Feather name="x" size={14} color={T.white} />
      </Pressable>
    </View>
  ) : (
    <Pressable style={styles.addPhoto} onPress={choose} disabled={uploading} accessibilityRole="button" accessibilityLabel="Add photo">
      {uploading ? <ActivityIndicator color={T.inkSoft} /> : <Feather name="camera" size={22} color={T.inkSoft} />}
      <Text style={styles.addPhotoText}>{uploading ? 'Uploading…' : 'Add photo (optional)'}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------

export function OwnerLineSheet({
  line,
  stock,
  onDismiss,
  onSave,
  onRemove,
}: {
  /** null: add a free-text line. */
  line: ProductionOrderLine | null;
  /** What Production has now, for a line from Production (with its unit). */
  stock?: string | null;
  onDismiss: () => void;
  onSave: (fields: { name: string; qty: number | null; note: string; photo: CloudImage | null }) => Promise<string | null>;
  onRemove?: () => void;
}) {
  const fromStock = line?.source === 'stock';
  const [photo, setPhoto] = useState<CloudImage | null>(line?.photo ?? null);
  const [uploading, setUploading] = useState(false);
  const [name, setName] = useState(line?.name ?? '');
  const [qty, setQty] = useState(line?.qty != null ? String(line.qty) : '');
  const [note, setNote] = useState(line?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setError('');
    if (!fromStock && !name.trim()) return setError('Enter the item');
    const q = readQty(qty, fromStock);
    if (!q.ok) return setError(q.error);
    setSaving(true);
    const err = await onSave({ name, qty: q.qty, note, photo });
    setSaving(false);
    if (err) return setError(err);
    onDismiss();
  };

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title={line ? line.name : 'Other item'}
      subtitle={fromStock ? (stock != null ? `${stock} in stock` : 'From stock') : 'Not in stock'}
      icon={fromStock ? 'package' : 'edit-3'}
      footer={<Actions onRemove={onRemove} onSave={() => void save()} saving={saving || uploading} saveLabel={line ? 'Save' : 'Add'} />}
    >
      {!fromStock ? <LinePhoto photo={photo} onChange={setPhoto} onBusy={setUploading} onError={setError} /> : null}
      {!fromStock ? (
        <PaperOutlinedField label="Item" defaultValue={line?.name ?? ''} onChangeText={setName} maxLength={200} autoFocus={!line} />
      ) : null}
      <PaperOutlinedField
        label={fromStock ? 'Quantity' : 'Quantity (optional)'}
        defaultValue={line?.qty != null ? String(line.qty) : ''}
        onChangeText={setQty}
        keyboardType="number-pad"
        maxLength={6}
        style={styles.field}
      />
      <PaperOutlinedField
        label="Note (optional)"
        placeholder="e.g. buy from the market"
        defaultValue={line?.note ?? ''}
        onChangeText={setNote}
        maxLength={1000}
        multiline
        style={styles.field}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SheetFrame>
  );
}

// ---------------------------------------------------------------------------

export function TheirLineSheet({
  onDismiss,
  onSave,
}: {
  onDismiss: () => void;
  onSave: (fields: { name: string; qty: number | null; photo: CloudImage | null; reply: string }) => Promise<string | null>;
}) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<CloudImage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Enter the item');
    const q = readQty(qty, false);
    if (!q.ok) return setError(q.error);
    setSaving(true);
    const err = await onSave({ name, qty: q.qty, photo, reply: note });
    setSaving(false);
    if (err) return setError(err);
    onDismiss();
  };

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title="Add item"
      subtitle="Anything extra being sent"
      icon="plus"
      footer={<Actions onSave={() => void save()} saving={saving || uploading} saveLabel="Add" />}
    >
      <LinePhoto photo={photo} onChange={setPhoto} onBusy={setUploading} onError={setError} />
      <PaperOutlinedField label="Item" defaultValue="" onChangeText={setName} maxLength={200} style={styles.field} />
      <PaperOutlinedField
        label="Quantity (optional)"
        defaultValue=""
        onChangeText={setQty}
        keyboardType="number-pad"
        maxLength={6}
        style={styles.field}
      />
      <PaperOutlinedField label="Note (optional)" defaultValue="" onChangeText={setNote} maxLength={1000} multiline style={styles.field} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SheetFrame>
  );
}

// ---------------------------------------------------------------------------

export function ReplySheet({
  line,
  onDismiss,
  onSave,
}: {
  line: ProductionOrderLine;
  onDismiss: () => void;
  onSave: (reply: string) => Promise<string | null>;
}) {
  const [text, setText] = useState(line.reply ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    const err = await onSave(text);
    setSaving(false);
    if (err) return setError(err);
    onDismiss();
  };

  return (
    <SheetFrame
      visible
      onDismiss={onDismiss}
      title={line.name}
      subtitle={line.qty != null ? `Quantity ${line.qty}` : 'Your note'}
      icon="message-square"
      footer={<Actions onSave={() => void save()} saving={saving} saveLabel="Save note" />}
    >
      <PaperOutlinedField
        label="Note"
        placeholder="e.g. only 50 available, buy 50"
        defaultValue={line.reply ?? ''}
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
  field: { marginTop: 8 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, height: 46, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  removeBtn: { backgroundColor: T.coralSoft },
  saveBtn: { backgroundColor: T.charcoal },
  btnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  photo: { width: '100%', height: 200, borderRadius: 14, backgroundColor: T.soft },
  addPhoto: {
    height: 120,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: T.soft2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  addPhotoText: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.inkSoft },
  photoX: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

