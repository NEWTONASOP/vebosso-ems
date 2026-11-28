// ============================================================================
// VEBOSSO EMS — Add / edit one Production item
// The photo (camera or gallery; the file picker on the web), a name and how
// many are in stock. The photo is shrunk and sent to
// Cloudinary as soon as it is picked; Save writes the item.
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
import { addProductionItem, deleteProductionItem, updateProductionItem } from '../lib/production';
import { useAuthStore } from '../store/authStore';
import { CloudImage, ProductionItem } from '../types/database';
import { ImageViewerModal } from './ImageViewerModal';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SheetFrame } from './SheetFrame';

export function ProductionItemSheet({
  item,
  categoryId,
  categoryName,
  onDismiss,
  onSaved,
  onDeleted,
}: {
  /** null: a new item in `categoryId`. */
  item: ProductionItem | null;
  categoryId: string;
  categoryName: string;
  onDismiss: () => void;
  onSaved: (item: ProductionItem, isNew: boolean) => void;
  onDeleted: (id: string) => void;
}) {
  const myName = useAuthStore((s) => s.profile?.full_name ?? null);
  // The boxes keep their own text (see PaperOutlinedField); these only follow it.
  const [name, setName] = useState(item?.name ?? '');
  const [stock, setStock] = useState(item ? String(item.stock) : '');
  const [photo, setPhoto] = useState<CloudImage | null>(item?.photo ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(false);

  const pick = async (source: 'library' | 'camera') => {
    setError('');
    try {
      const perm =
        source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') return setError('Permission is needed to add a photo');
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8 });
      if (res.canceled || !res.assets?.length) return;
      setUploading(true);
      const up = await uploadImage(res.assets[0].uri, myName, PRODUCTION_IMAGE_PRESET);
      if (up.success) setPhoto(up.data);
      else setError(up.error);
    } catch (e: any) {
      setError(e?.message || 'Could not add the photo');
    } finally {
      setUploading(false);
    }
  };

  /** Phone: camera or gallery. Web: the file picker only. */
  const choosePhoto = () => {
    if (Platform.OS === 'web') return void pick('library');
    Alert.alert(photo ? 'Change photo' : 'Add photo', undefined, [
      { text: 'Take a photo', onPress: () => void pick('camera') },
      { text: 'Choose from gallery', onPress: () => void pick('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Enter a name');
    const count = stock.trim() === '' ? 0 : Number(stock.trim());
    if (!Number.isInteger(count) || count < 0) return setError('Stock must be a whole number, 0 or more');
    setSaving(true);
    const input = { category_id: item?.category_id ?? categoryId, name, stock: count, photo };
    const res = item ? await updateProductionItem(item.id, input) : await addProductionItem(input);
    setSaving(false);
    if (!res.success) return setError(res.error);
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
          <Pressable style={[styles.btn, styles.saveBtn]} onPress={() => void save()} disabled={saving || uploading}>
            {saving ? <ActivityIndicator color={T.white} /> : <Text style={[styles.btnText, { color: T.white }]}>{item ? 'Save' : 'Add item'}</Text>}
          </Pressable>
        </View>
      }
    >
      {photo ? (
        <View>
          <Pressable onPress={() => setViewing(true)} accessibilityRole="imagebutton" accessibilityLabel="Open photo">
            <Image source={{ uri: photo.url }} style={styles.photo} contentFit="cover" />
          </Pressable>
          <Pressable onPress={choosePhoto} disabled={uploading} style={styles.change} hitSlop={6}>
            {uploading ? <ActivityIndicator size="small" color={T.inkSoft} /> : <Feather name="camera" size={14} color={T.ink} />}
            <Text style={styles.changeText}>{uploading ? 'Uploading…' : 'Change photo'}</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable style={styles.addPhoto} onPress={choosePhoto} disabled={uploading} accessibilityRole="button" accessibilityLabel="Add photo">
          {uploading ? <ActivityIndicator color={T.inkSoft} /> : <Feather name="camera" size={22} color={T.inkSoft} />}
          <Text style={styles.addPhotoText}>{uploading ? 'Uploading…' : 'Add photo'}</Text>
        </Pressable>
      )}

      <PaperOutlinedField label="Name" defaultValue={item?.name ?? ''} onChangeText={setName} maxLength={120} style={styles.field} />
      <PaperOutlinedField
        label="In stock"
        defaultValue={item ? String(item.stock) : ''}
        onChangeText={setStock}
        keyboardType="number-pad"
        maxLength={7}
        style={styles.field}
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <ImageViewerModal uri={viewing && photo ? photo.url : null} title={name} onDismiss={() => setViewing(false)} />
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', height: 220, borderRadius: 14, backgroundColor: T.soft },
  change: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 8 },
  changeText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: T.ink },
  addPhoto: {
    height: 140,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: T.soft2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 4,
  },
  addPhotoText: { fontFamily: 'Inter_600SemiBold', fontSize: 13.5, color: T.inkSoft },
  field: { marginTop: 8 },
  error: { fontFamily: 'Inter_500Medium', fontSize: 13, color: T.coral, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, height: 46, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  deleteBtn: { backgroundColor: T.coralSoft },
  saveBtn: { backgroundColor: T.charcoal },
  btnText: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
});
