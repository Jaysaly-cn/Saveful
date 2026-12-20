import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Image, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card, Entry, mediaUrl } from '../lib/api';
import { font, useTheme } from '../lib/theme';
import { ComparisonTable } from './ComparisonTable';
import { Pill } from './ui';

export type Selection = { card: Card; entry?: Entry };
export const nameOf = (x: Selection) => x.entry?.name || x.card.title;
const poster = (x: Selection) => x.entry?.frame_url || x.card.video.thumbnail_url || x.card.frames[0]?.url;
const label = (text: string) => text.replace(/_/g, ' ').replace(/^./, ch => ch.toUpperCase());

export function ScopePicker({ cards, select, close }: {
  cards: Card[]; select: (x: Selection) => void; close: () => void;
}) {
  const { c } = useTheme();
  const [query, setQuery] = useState('');
  const options = useMemo(() => {
    const term = query.trim().toLowerCase();
    return cards.flatMap(card => {
      if (card.title_only) return [];
      const rows: Selection[] = [{ card }];
      for (const entry of card.entries ?? []) {
        rows.push({ card, entry });
      }
      return rows.filter(x => [card.title, nameOf(x), x.entry?.kind, ...Object.values(x.entry?.fields ?? {})]
        .some(v => v?.toLowerCase().includes(term)));
    });
  }, [cards, query]);

  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ flex: 1, width: '100%', alignSelf: 'center', maxWidth: 640, padding: 18, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ ...font.headline, color: c.text, flex: 1 }}>
              Choose a video or entry
            </Text>
            <Pill text="Cancel" onPress={close} />
          </View>
          <TextInput value={query} onChangeText={setQuery} placeholder="Search by title or name"
            placeholderTextColor={c.sub} style={{ ...font.body, color: c.text, backgroundColor: c.card,
              borderRadius: 16, padding: 14 }} />
          <FlatList data={options} keyboardShouldPersistTaps="handled"
            keyExtractor={x => x.card.id + '/' + (x.entry?.id ?? '')}
            ListEmptyComponent={<Text style={{ ...font.body, color: c.sub, paddingVertical: 16 }}>
              {query ? 'No matches. Try a shorter name.' : 'No processed videos yet.'}
            </Text>}
            renderItem={({ item: x }) => (
              <Pressable accessibilityRole="button" onPress={() => select(x)} style={{ paddingVertical: 14, borderBottomWidth: 1,
                borderBottomColor: c.line, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {poster(x) ? <Image source={{ uri: mediaUrl(poster(x)) }} style={{ width: 54, height: 48, borderRadius: 12 }} />
                  : <Ionicons name={x.entry ? 'bookmark-outline' : 'film-outline'} color={c.accent} size={19} />}
                <View style={{ flex: 1 }}>
                  <Text style={{ ...font.headline, color: c.text }}>{nameOf(x)}</Text>
                  <Text style={{ ...font.caption, color: c.sub }} numberOfLines={2}>
                    {x.entry ? [label(x.entry.kind), x.entry.t, x.card.title].filter(Boolean).join(' · ') : 'Whole video'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" color={c.faint} size={16} />
              </Pressable>
            )} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function ScopePanel({ scope, add, compare, clear }: {
  scope: Selection[]; add: (x: Selection) => void; compare: () => void; clear: (index: number) => void;
}) {
  const { c } = useTheme();
  const x = scope[0];
  return <View style={{ marginHorizontal: 16, backgroundColor: c.card, borderRadius: 18, padding: 14, marginTop: 10, gap: 12 }}>
    {scope.length > 1 ? <>
      <View style={{ alignItems: 'flex-start' }}>
        <Pill text="Edit comparison" tone="accent" icon="options-outline" onPress={compare} />
      </View>
      <ComparisonTable scope={scope} add={add} clear={clear} />
    </> : <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable style={{ flex: 1, gap: 4 }} onPress={() => router.push({ pathname: '/item/[id]',
          params: { id: String(x.card.id), version: x.card.source_version, entryId: x.entry?.id } })}>
          <Text style={{ ...font.headline, color: c.text }}>{nameOf(x)}</Text>
          <Text style={{ ...font.caption, color: c.accent }}>{x.entry ? [x.entry.t, x.card.title].filter(Boolean).join(' · ') : 'View video card'}</Text>
        </Pressable>
        <Pressable accessibilityLabel={'Remove ' + nameOf(x)} accessibilityRole="button" hitSlop={8} onPress={() => clear(0)}>
          <Ionicons name="close-circle" color={c.faint} size={20} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {x.entry && <Pill text="To plan" icon="add" onPress={() => add(x)} />}
        <Pill text="Compare" icon="git-compare-outline" tone="accent" onPress={compare} />
      </View>
    </>}
  </View>;
}
