import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { Order } from '../lib/libraryOrder';
import { font, useTheme } from '../lib/theme';

export function SortMenu({ entries, order, searching, select }: {
  entries: boolean; order: Order; searching: boolean; select: (order: Order) => void;
}) {
  const [open, toggle] = useState(false);
  const { c } = useTheme();
  const names: Record<Order, string> = {
    auto: searching ? 'Relevance' : 'Newest', newest: 'Newest', oldest: 'Oldest', name: 'Name A–Z',
    long: 'Longest', short: 'Shortest', time: 'Moment time', kind: 'Entry type',
  };
  const choices: Order[] = ['auto', ...(searching ? ['newest' as const] : []), 'oldest', 'name',
    ...(entries ? ['kind', 'time'] as const : ['long', 'short'] as const)];
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Sort results" onPress={() => toggle(true)}
      style={{ flexDirection: 'row', minHeight: 38, gap: 4, alignItems: 'center' }}>
      <Ionicons name="swap-vertical" size={15} color={c.accent} />
      <Text style={{ ...font.sub, color: c.accent }}>{names[order]}</Text>
    </Pressable>
    <Modal transparent visible={open} animationType="fade" onRequestClose={() => toggle(false)}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <Pressable accessibilityLabel="Cancel sort" onPress={() => toggle(false)}
          style={{ position: 'absolute', inset: 0, backgroundColor: '#11183066' }} />
        <View style={{ backgroundColor: c.card, borderRadius: 20, padding: 18, width: '100%', maxWidth: 400, alignSelf: 'center' }}>
          <Text style={{ ...font.headline, color: c.text, marginBottom: 12 }}>Sort {entries ? 'entries' : 'videos'}</Text>
          {choices.map(key => <Pressable accessibilityRole="button" key={key}
            onPress={() => { select(key); toggle(false); }} style={{ flexDirection: 'row', paddingVertical: 14 }}>
            <Text style={{ flex: 1, ...font.callout, color: c.text }}>{names[key]}</Text>
            {(order === key || (!searching && key === 'auto' && order === 'newest')) &&
              <Ionicons name="checkmark" size={18} color={c.accent} />}
          </Pressable>)}
        </View>
      </View>
    </Modal>
  </>;
}
