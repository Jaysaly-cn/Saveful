import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import type { EntryType } from '../lib/savedEntries';
import { font, useTheme } from '../lib/theme';

const types = [
  { value: undefined, label: 'All types' },
  { value: 'item', label: 'Items' },
  { value: 'skill', label: 'Skills' },
  { value: 'inspiration', label: 'Inspiration' },
  { value: 'knowledge', label: 'Knowledge' },
  { value: 'parameter', label: 'Parameters' },
] as const;

export function EntryFilters({ savedOnly, kind, onSelect, collection, copy }: {
  savedOnly: boolean; kind?: EntryType; onSelect: (saved: boolean, type?: EntryType) => void;
  collection?: string; copy?: () => void;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const current = types.find(t => t.value === kind)!;
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 10, marginTop: 8 }}>
      {!collection && <View style={{ flexDirection: 'row', backgroundColor: c.fill, padding: 3, borderRadius: 12 }}>
        {[false, true].map(saved => {
          const active = saved === savedOnly;
          return <Pressable key={String(saved)} accessibilityRole="tab" accessibilityLabel={saved ? 'Saved' : 'All'} aria-selected={active}
            onPress={() => onSelect(saved, kind)} style={{ flexDirection: 'row', gap: 4, alignItems: 'center',
              paddingHorizontal: 12, minHeight: 34, borderRadius: 10, backgroundColor: active ? c.card : 'transparent' }}>
            {saved && <Ionicons name="bookmark" size={13} color={active ? c.accent : c.sub} />}
            <Text style={{ ...font.sub, fontWeight: '700', color: active ? c.accent : c.sub }}>{saved ? 'Saved' : 'All'}</Text>
          </Pressable>;
        })}
      </View>}
      <Pressable accessibilityRole="button" accessibilityLabel="Filter entry type" onPress={() => setOpen(true)}
        style={{ flexDirection: 'row', flexShrink: 1, gap: 5, minHeight: 40, alignItems: 'center' }}>
        <Text numberOfLines={1} style={{ ...font.callout, color: kind ? c.accent : c.text, flexShrink: 1, fontWeight: '600' }}>{current.label}</Text>
        <Ionicons name="chevron-down" color={kind ? c.accent : c.sub} size={14} />
      </Pressable>
      {copy && <Pressable accessibilityRole="button" accessibilityLabel="Copy brief" onPress={copy}
        style={{ marginLeft: 'auto', flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 40, paddingHorizontal: 4 }}>
        <Ionicons name="copy-outline" size={18} color={c.accent} />
        {!!collection && <Text style={{ ...font.sub, color: c.accent, fontWeight: '600' }}>Copy brief</Text>}
      </Pressable>}
    </View>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}>
        <Pressable accessibilityLabel="Close filter" onPress={() => setOpen(false)}
          style={{ position: 'absolute', inset: 0, backgroundColor: c.scrim }} />
        <View style={{ backgroundColor: c.card, borderRadius: 22, padding: 18, maxHeight: '88%',
          width: '100%', maxWidth: 440, alignSelf: 'center' }}>
          <Text style={{ ...font.headline, color: c.text, marginBottom: 10 }}>Entry type</Text>
          <ScrollView>
            {types.map(t => <Pressable key={t.label} accessibilityRole="radio" aria-checked={t.value === kind}
              onPress={() => { onSelect(savedOnly, t.value); setOpen(false); }}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48 }}>
              <Text style={{ ...font.body, flex: 1, color: c.text }}>{t.label}</Text>
              {t.value === kind && <Ionicons name="checkmark-circle" size={21} color={c.accent} />}
            </Pressable>)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}
