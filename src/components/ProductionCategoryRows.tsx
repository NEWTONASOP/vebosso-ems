// ============================================================================
// VEBOSSO EMS — Production categories and folders, as rows
//   CategoryRows        a list of categories (top level, or the folders inside
//                       one): cover photo, name, what is in it, ⋮ rename/remove
//   useCategoryEditor   the add / rename sheet and the remove prompt, for the
//                       Production page and inside a category alike
// A folder's count and cover include everything inside it, however deep (087).
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Dispatch, SetStateAction, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Menu, Text } from 'react-native-paper';
import { AppTheme as T, screenChrome } from '../constants/theme';
import { Alert } from '../lib/alert';
import { imageThumb } from '../lib/cloudinary';
import {
  addProductionCategory,
  childrenOf,
  deleteProductionCategory,
  renameProductionCategory,
  withDescendants,
} from '../lib/production';
import { ProductionCategory, ProductionItem } from '../types/database';
import { PaperOutlinedField } from './PaperOutlinedField';
import { SheetFrame } from './SheetFrame';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is in a category: its folders and every item, however deep. */
function contents(all: ProductionCategory[], items: ProductionItem[], id: string) {
  const ids = withDescendants(all, id);
  const inside = items.filter((it) => ids.has(it.category_id));
  return { folders: childrenOf(all, id).length, items: inside.length, cover: inside.find((it) => it.photo)?.photo ?? null };
}

export function CategoryRows({
  list,
  all,
  items,
  onOpen,
  onRename,
  onRemove,
}: {
  list: ProductionCategory[];
  all: ProductionCategory[];
  items: ProductionItem[];
  onOpen: (c: ProductionCategory) => void;
  onRename: (c: ProductionCategory) => void;
  onRemove: (c: ProductionCategory) => void;
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  return (
    <>
      {list.map((c) => {
        const inside = contents(all, items, c.id);
        const meta = [inside.folders ? plural(inside.folders, 'folder', 'folders') : '', inside.items ? plural(inside.items, 'item', 'items') : '']
          .filter(Boolean)
          .join(' · ');
        return (
          <Pressable
            key={c.id}
            onPress={() => onOpen(c)}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
            accessibilityLabel={`${c.name}, ${meta || 'empty'}`}
          >
            {inside.cover ? (
              <Image source={{ uri: imageThumb(inside.cover, 120) }} style={styles.cover} contentFit="cover" />
            ) : (
              <View style={[styles.cover, styles.coverEmpty]}>
                <Feather name={inside.folders ? 'folder' : 'package'} size={18} color={T.mute} />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={1}>
                {c.name}
              </Text>
              <Text style={styles.meta} numberOfLines={1}>
                {meta || 'Empty'}
              </Text>
            </View>
            <Menu
              visible={menuFor === c.id}
              onDismiss={() => setMenuFor(null)}
              anchor={
                <Pressable onPress={() => setMenuFor(c.id)} style={styles.more} hitSlop={6} accessibilityLabel={`More for ${c.name}`}>
                  <Feather name="more-vertical" size={16} color={T.ink} />
                </Pressable>
              }
              contentStyle={styles.menu}
            >
              <Menu.Item
                leadingIcon="pencil-outline"
                title="Rename"
                onPress={() => {
                  setMenuFor(null);
                  onRename(c);
                }}
              />
              <Menu.Item
                leadingIcon="trash-can-outline"
                title="Remove"
                titleStyle={{ color: T.coral }}
                onPress={() => {
                  setMenuFor(null);
                  onRemove(c);
                }}
              />
            </Menu>
            <Feather name="chevron-right" size={18} color={T.mute} />
          </Pressable>
        );
      })}
    </>
  );
}

/**
 * Add (inside `parentId`, or at the top level) / rename a category, and
 * remove an empty one. Render `sheet` once on the screen.
 */
export function useCategoryEditor({
  all,
  items,
  setCategories,
  onSnack,
}: {
  all: ProductionCategory[];
  items: ProductionItem[];
  setCategories: Dispatch<SetStateAction<ProductionCategory[]>>;
  onSnack: (m: string) => void;
}) {
  // Adding (no id; into parentId) or renaming (id).
  const [naming, setNaming] = useState<{ id: string | null; parentId: string | null; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!naming) return;
    setSaving(true);
    const res = naming.id
      ? await renameProductionCategory(naming.id, naming.text)
      : await addProductionCategory(naming.text, naming.parentId);
    setSaving(false);
    if (!res.success) return onSnack(res.error);
    setCategories((list) => [...list.filter((c) => c.id !== res.data.id), res.data].sort((a, b) => a.name.localeCompare(b.name)));
    onSnack(naming.id ? 'Renamed' : `${res.data.name} added`);
    setNaming(null);
  };

  const remove = (c: ProductionCategory) => {
    const inside = contents(all, items, c.id);
    if (inside.folders || inside.items) {
      Alert.alert(
        `${c.name} isn't empty`,
        `It has ${[inside.folders ? plural(inside.folders, 'folder', 'folders') : '', inside.items ? plural(inside.items, 'item', 'items') : '']
          .filter(Boolean)
          .join(' and ')}. Move or delete them first, then remove it.`,
      );
      return;
    }
    Alert.alert(`Remove ${c.name}?`, 'It is empty.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteProductionCategory(c.id);
          if (!res.success) return onSnack(res.error);
          setCategories((list) => list.filter((x) => x.id !== c.id));
          onSnack(`${c.name} removed`);
        },
      },
    ]);
  };

  const inFolder = naming?.parentId ? all.find((c) => c.id === naming.parentId)?.name : null;
  const sheet = naming ? (
    <SheetFrame
      visible
      onDismiss={() => setNaming(null)}
      title={naming.id ? 'Rename' : inFolder ? `New folder in ${inFolder}` : 'Add a category'}
      subtitle={naming.id ? undefined : inFolder ? 'Like Roses inside Flower' : 'Like Flower, Machines or Welcome boards'}
      icon={naming.parentId ? 'folder-plus' : 'package'}
      footer={
        <Pressable style={styles.saveBtn} onPress={() => void save()} disabled={saving}>
          {saving ? <ActivityIndicator color={T.white} /> : <Text style={styles.saveText}>{naming.id ? 'Save' : inFolder ? 'Add folder' : 'Add category'}</Text>}
        </Pressable>
      }
    >
      <PaperOutlinedField
        label="Name"
        value={naming.text}
        onChangeText={(t) => setNaming({ ...naming, text: t })}
        maxLength={80}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
    </SheetFrame>
  ) : null;

  return {
    startAdd: (parentId: string | null) => setNaming({ id: null, parentId, text: '' }),
    startRename: (c: ProductionCategory) => setNaming({ id: c.id, parentId: c.parent_id ?? null, text: c.name }),
    remove,
    sheet,
  };
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginBottom: 10,
    ...screenChrome.card,
  },
  cover: { width: 48, height: 48, borderRadius: 12, backgroundColor: T.soft },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: 'Inter_700Bold', fontSize: 15.5, color: T.ink },
  meta: { fontFamily: 'Inter_400Regular', fontSize: 12.5, color: T.mute, marginTop: 1 },
  more: { width: 32, height: 32, borderRadius: 11, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  menu: { backgroundColor: T.card, borderRadius: 14 },
  saveBtn: { height: 48, borderRadius: 999, backgroundColor: T.charcoal, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: T.white },
});
