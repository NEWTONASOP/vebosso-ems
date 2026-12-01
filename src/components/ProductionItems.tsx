// ============================================================================
// VEBOSSO EMS — Production items as a grid of cards
// Each card: the photo, the name, and the stock with − / + right on it, so a
// count can be fixed without opening anything. Tap the card for the rest.
// Used inside a category and for search results across all of Production.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Dispatch, SetStateAction, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { AppTheme as T, screenChrome } from '../constants/theme';
import { imageThumb } from '../lib/cloudinary';
import { adjustProductionStock, qtyText } from '../lib/production';
import { ProductionItem } from '../types/database';

const GAP = 10;

/**
 * − / + on a card. The count changes on screen at once and the database adds
 * the same step on its side, so fast taps all count. If a step fails it is
 * undone on screen and `onError` says why.
 */
export function useStockStepper(setItems: Dispatch<SetStateAction<ProductionItem[]>>, onError: (m: string) => void) {
  return (item: ProductionItem, delta: number) => {
    if (item.stock + delta < 0) return;
    // Never below 0 on screen either; the database stops at 0 the same way.
    setItems((list) => list.map((x) => (x.id === item.id ? { ...x, stock: Math.max(0, x.stock + delta) } : x)));
    void adjustProductionStock(item.id, delta).then((res) => {
      if (res.success) return;
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, stock: Math.max(0, x.stock - delta) } : x)));
      onError(res.error);
    });
  };
}

export function ProductionItemGrid({
  items,
  onOpen,
  onStep,
  categoryNameOf,
}: {
  items: ProductionItem[];
  onOpen: (item: ProductionItem) => void;
  onStep: (item: ProductionItem, delta: number) => void;
  /** Search results span categories: show which one each item is in. */
  categoryNameOf?: (id: string) => string | null;
}) {
  const [width, setWidth] = useState(0);
  const columns = width >= 900 ? 5 : width >= 640 ? 4 : width >= 460 ? 3 : 2;
  const cardWidth = width ? Math.floor((width - GAP * (columns - 1)) / columns) : 0;

  return (
    <View style={styles.grid} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {cardWidth
        ? items.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              width={cardWidth}
              categoryName={categoryNameOf?.(item.category_id) ?? null}
              onOpen={() => onOpen(item)}
              onStep={(d) => onStep(item, d)}
            />
          ))
        : null}
    </View>
  );
}

function ItemCard({
  item,
  width,
  categoryName,
  onOpen,
  onStep,
}: {
  item: ProductionItem;
  width: number;
  categoryName: string | null;
  onOpen: () => void;
  onStep: (delta: number) => void;
}) {
  return (
    <View style={[styles.card, { width }]}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${item.name}, ${qtyText(item.stock, item.unit)} in stock`}>
        {item.photo ? (
          <Image source={{ uri: imageThumb(item.photo, 400) }} style={[styles.photo, { height: width }]} contentFit="cover" />
        ) : (
          <View style={[styles.photo, styles.noPhoto, { height: width }]}>
            <Feather name="image" size={22} color={T.mute} />
          </View>
        )}
        {item.video ? (
          <View style={styles.videoMark} accessibilityLabel="Has a video">
            <Feather name="video" size={12} color={T.white} />
          </View>
        ) : null}
        <View style={styles.text}>
          <Text style={styles.name} numberOfLines={2}>
            {item.name}
          </Text>
          {categoryName ? (
            <Text style={styles.meta} numberOfLines={1}>
              {categoryName}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <View style={styles.stepper}>
        <Pressable
          onPress={() => onStep(-1)}
          disabled={item.stock <= 0}
          hitSlop={6}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.stepPressed, item.stock <= 0 && { opacity: 0.35 }]}
          accessibilityRole="button"
          accessibilityLabel={`One less ${item.name}`}
        >
          <Feather name="minus" size={15} color={T.ink} />
        </Pressable>
        <Text style={styles.stock} numberOfLines={1}>
          {item.stock}
          {item.unit && item.unit !== 'pcs' ? <Text style={styles.unit}>{` ${item.unit === 'packet' ? 'pkt' : item.unit}`}</Text> : null}
        </Text>
        <Pressable
          onPress={() => onStep(1)}
          hitSlop={6}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.stepPressed]}
          accessibilityRole="button"
          accessibilityLabel={`One more ${item.name}`}
        >
          <Feather name="plus" size={15} color={T.ink} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  card: { ...screenChrome.card, borderRadius: 16, overflow: 'hidden' },
  photo: { width: '100%', backgroundColor: T.soft },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
  videoMark: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { paddingHorizontal: 10, paddingTop: 8 },
  name: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.ink },
  meta: { fontFamily: 'Inter_400Regular', fontSize: 12, color: T.mute, marginTop: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', padding: 8, gap: 6 },
  stepBtn: { width: 30, height: 30, borderRadius: 10, backgroundColor: T.soft, alignItems: 'center', justifyContent: 'center' },
  stepPressed: { backgroundColor: T.soft2 },
  stock: { flex: 1, textAlign: 'center', fontFamily: 'Inter_700Bold', fontSize: 15, color: T.ink },
  unit: { fontFamily: 'Inter_500Medium', fontSize: 12, color: T.mute },
});
