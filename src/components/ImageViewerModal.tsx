// ============================================================================
// VEBOSSO EMS — Photo popup
// A photo shown big, in full, over whatever is behind it. Tap the X, the dark
// area or the photo to close.
// ============================================================================

import { Feather } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { imageSource } from '../lib/imageSource';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Modal, Portal, Text } from 'react-native-paper';
import { AppTheme as T } from '../constants/theme';

export function ImageViewerModal({
  uri,
  title,
  caption,
  warning,
  onDismiss,
}: {
  /** Shown while set; null closes it. */
  uri: string | null;
  title?: string;
  /** Optional time/location stamp overlaid at the bottom of the photo. */
  caption?: string | null;
  warning?: string | null;
  onDismiss: () => void;
}) {
  const { height } = useWindowDimensions();

  return (
    <Portal>
      <Modal visible={!!uri} onDismiss={onDismiss} contentContainerStyle={styles.container}>
        <View style={styles.head}>
          <Text style={styles.title} numberOfLines={1}>{title ?? ''}</Text>
          <Pressable style={styles.close} onPress={onDismiss} hitSlop={8} accessibilityLabel="Close photo">
            <Feather name="x" size={18} color={T.white} />
          </Pressable>
        </View>
        {uri ? (
          <Pressable onPress={onDismiss} accessibilityLabel="Close photo" style={styles.imageWrap}>
            <Image source={imageSource(uri)} style={[styles.image, { height: Math.round(height * 0.72) }]} contentFit="contain" />
            {caption || warning ? (
              <View style={styles.stampBar}>
                {caption ? <Text style={styles.stampText}>{caption}</Text> : null}
                {warning ? <Text style={styles.stampWarn}>{warning}</Text> : null}
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 12,
    borderRadius: 20,
    backgroundColor: T.charcoalDeep,
    padding: 12,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10, paddingLeft: 4 },
  title: { flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 14, color: T.white },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageWrap: {
    position: 'relative',
    borderRadius: 12,
    overflow: 'hidden',
  },
  image: { width: '100%', borderRadius: 12 },
  stampBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(10, 15, 30, 0.76)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  stampText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12.5,
    color: T.white,
    lineHeight: 18,
  },
  stampWarn: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#FCA5A5',
  },
});
