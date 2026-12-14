import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { SmoothTextInput } from '../../../components/SmoothTextInput';
import { appUpdates } from '../../../constants/appUpdates';
import { AppSpace, AppTheme as T, screenChrome } from '../../../constants/theme';
import { useAuthStore } from '../../../store/authStore';

const colors = { New: T.green, Improved: T.blue, Fixed: T.charcoal };

export default function UpdatesScreen() {
  const router = useRouter();
  const owner = useAuthStore(s => s.profile?.role === 'owner');
  const [query, setQuery] = useState('');
  if (!owner) return null;

  const term = query.trim().toLowerCase();
  const entries = appUpdates.filter(({ kind, title, detail }) =>
    [kind, title, detail].some(text => text.toLowerCase().includes(term))
  );

  return (
    <View style={screenChrome.root}>
      <View style={styles.header}>
        <Pressable
          style={screenChrome.iconButton}
          accessibilityRole="button"
          accessibilityLabel="Back to settings"
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(owner)/settings')}
        >
          <Feather name="arrow-left" size={18} color={T.charcoal} />
        </Pressable>
        <Text style={screenChrome.title}>Updates</Text>
      </View>
      <View style={styles.search}>
        <Feather name="search" color={T.mute} size={17} />
        <SmoothTextInput style={styles.input} value={query} onChangeText={setQuery}
          accessibilityLabel="Search updates" placeholder="Search updates" placeholderTextColor={T.mute}
          autoCorrect={false} />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQuery('')}>
            <Feather name="x" size={18} color={T.charcoal} />
          </Pressable>
        ) : null}
      </View>
      <FlatList
        data={entries}
        keyExtractor={item => item.title}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<Text style={styles.caption}>Newest first</Text>}
        ListEmptyComponent={<Text style={styles.body}>No matching updates. Try another search.</Text>}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={[styles.caption, { color: colors[item.kind] }]}>{item.kind}</Text>
            <Text accessibilityRole="header" style={styles.title}>{item.title}</Text>
            <Text selectable style={styles.body}>{item.detail}</Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { ...screenChrome.header, flexDirection: 'row', alignItems: 'center', gap: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: AppSpace.screen,
    borderRadius: 14, backgroundColor: T.card, paddingHorizontal: 14 },
  input: { flex: 1, color: T.ink, minHeight: 46, fontSize: 15 },
  list: { padding: AppSpace.screen, gap: 12, paddingBottom: 120 },
  card: { backgroundColor: T.card, borderRadius: 16, padding: 16, gap: 6 },
  caption: { color: T.mute, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  title: { fontFamily: 'Inter_700Bold', fontSize: 16, color: T.ink },
  body: { fontSize: 14, lineHeight: 21, color: T.inkSoft },
});
