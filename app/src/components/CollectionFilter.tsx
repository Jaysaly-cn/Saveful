import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import type { Collection } from '../lib/api';
import { collectionCounts, collectionKey, mixedCollections } from '../lib/mixedCollections';
import type { SavedEntry } from '../lib/savedEntries';
import { font, useTheme } from '../lib/theme';
import type { Filter } from './LibraryData';
import { Pill } from './ui';

const symbols: Record<string, string> = {
  Recipes: '🍳', 'Food & Drinks': '☕', Travel: '🗺️', Fitness: '🏃', 'Health & Wellness': '🌿',
  'Beauty & Skincare': '🧴', 'Fashion & Style': '🧥', 'Home & DIY': '🛠️', 'Tech & Gadgets': '📱',
  'Shopping Finds': '🛍️', 'Movies & TV': '🎬', Music: '🎧', Books: '📚', Learning: '💡',
  'Money & Career': '💼', 'Parenting & Family': '🏡', 'Pets & Animals': '🐾', 'Art & Design': '🎨',
  'Funny & Entertainment': '🎭',
};

type Props = {
  cols: Collection[]; saved: SavedEntry[]; filter: Filter;
  onChange: (value: Filter) => void; guides: number;
};

export function CollectionFilter({ cols, saved, filter, onChange, guides }: Props) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const pending = cols.reduce((n, col) => n + col.pending, 0);
  const builtins = new Set(cols.filter(col => col.builtin).map(col => col.id));
  const current = filter.kind === 'collection' ? collectionKey(filter.name) : '';
  const groups = mixedCollections(cols, saved);
  const selected = groups.find(group => collectionKey(group.name) === current);
  const choices = groups.filter(g => g.videos || g.entries || !g.id || !builtins.has(g.id))
    .sort((a, b) => Number(!!b.entries) - Number(!!a.entries));
  const results = choices.filter(g => collectionKey(g.name).includes(collectionKey(query)));
  const close = () => { setOpen(false); setQuery(''); };
  const choose = (value: Filter) => { close(); onChange(value); };
  const reset = () => choose({ kind: 'all' });
  const active = filter.kind === 'collection';
  const showGuides = guides > 0 || filter.kind === 'guides';
  const showReview = pending > 0 || filter.kind === 'review';
  if (!choices.length && !showGuides && !showReview && !active) return null;

  return (
    <View style={{ paddingHorizontal: 16, marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Show all collections"
        accessibilityState={{ expanded: open }} onPress={() => setOpen(true)}
        style={{ minHeight: 44, flex: active ? 1 : undefined, flexShrink: 1, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16,
          paddingHorizontal: 11, paddingVertical: 6, backgroundColor: active ? c.accentSoft : c.fill }}>
          <Ionicons name="folder-outline" size={15} color={active ? c.accent : c.text} />
          <Text numberOfLines={1} style={{ ...font.sub, fontWeight: '600', flexShrink: 1, color: active ? c.accent : c.text }}>
            {active ? selected?.name || filter.name : 'All collections'}
          </Text>
          {active && <Text style={{ ...font.caption, color: c.sub }}>
            {selected ? collectionCounts(selected) : '0 videos · 0 entries'}
          </Text>}
          <Ionicons name="chevron-down" size={14} color={active ? c.accent : c.sub} />
        </View>
      </Pressable>
      {active ? <Pressable accessibilityRole="button" accessibilityLabel="Clear collection" onPress={reset}
        style={{ width: 36, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="close-circle" size={20} color={c.sub} />
      </Pressable> : <>
        {showGuides && <Pill icon="list-circle-outline" text={`Guides · ${guides}`} selected={filter.kind === 'guides'}
          onPress={() => filter.kind === 'guides' ? reset() : choose({ kind: 'guides' })} />}
        {showReview && <Pill text={`To review · ${pending}`} tone="warn" selected={filter.kind === 'review'}
          onPress={() => filter.kind === 'review' ? reset() : choose({ kind: 'review' })} />}
      </>}
      <Modal transparent visible={open} animationType="fade" onRequestClose={close}>
        <View style={{ flex: 1, paddingHorizontal: 16, justifyContent: 'center' }}>
          <Pressable accessibilityLabel="Dismiss collections" onPress={close}
            style={{ position: 'absolute', inset: 0, backgroundColor: c.scrim }} />
          <View style={{ width: '100%', maxWidth: 460, alignSelf: 'center', maxHeight: '82%',
            padding: 18, borderRadius: 22, backgroundColor: c.card, gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <Text style={{ ...font.title, fontSize: 22, color: c.text, flex: 1 }}>Collections</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close collections" hitSlop={8} onPress={close}>
                <Ionicons name="close" size={24} color={c.sub} />
              </Pressable>
            </View>
            <Text style={{ ...font.sub, color: c.sub }}>Matching names appear together. Entries stay on this device. Only videos can be shared.</Text>
            {choices.length > 6 && <TextInput accessibilityLabel="Find collection" placeholder="Find a collection"
              placeholderTextColor={c.faint} value={query} onChangeText={setQuery} autoCorrect={false}
              style={{ ...font.callout, height: 44, flexShrink: 0, backgroundColor: c.fill, color: c.text, paddingHorizontal: 12, borderRadius: 12 }} />}
            <Pressable accessibilityRole="button" accessibilityState={{ selected: filter.kind === 'all' }}
              onPress={reset} style={{ minHeight: 42, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Ionicons name="albums-outline" size={18} color={c.accent} />
              <Text style={{ ...font.headline, fontSize: 16, color: c.accent, flex: 1 }}>All collections</Text>
              {filter.kind === 'all' && <Ionicons name="checkmark" size={19} color={c.accent} />}
            </Pressable>
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
              {results.map(g => {
                const key = collectionKey(g.name);
                const chosen = key === current;
                return <Pressable key={key} accessibilityRole="button" accessibilityLabel={g.name}
                  accessibilityState={{ selected: chosen }} onPress={() => choose({ kind: 'collection', name: g.name, id: g.id })}
                  style={{ flexDirection: 'row', gap: 10, alignItems: 'center', borderTopWidth: 1,
                    borderColor: c.line, paddingVertical: 10 }}>
                  <View style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center',
                    borderRadius: 12, backgroundColor: chosen ? c.accentSoft : c.fill }}>
                    {symbols[g.name] ? <Text style={{ fontSize: 20 }}>{symbols[g.name]}</Text>
                      : <Ionicons name={chosen ? 'folder-open' : 'folder-outline'} size={19} color={chosen ? c.accent : c.sub} />}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ ...font.callout, fontWeight: '600', color: chosen ? c.accent : c.text }}>{g.name}</Text>
                    <Text style={{ ...font.sub, color: c.sub }}>{collectionCounts(g)}</Text>
                  </View>
                  {chosen && <Ionicons name="checkmark" size={19} color={c.accent} />}
                </Pressable>;
              })}
              {results.length === 0 && <Text style={{ ...font.callout, color: c.sub, marginVertical: 14 }}>
                {query ? 'No collections match.' : 'Save an entry or file a video to get started.'}
              </Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
