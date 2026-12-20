import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';

import { catalog, Review, reviewer, sourceKey, withinLimits } from '../lib/reviews';
import { differentVideo } from '../lib/comparison';
import { font, useTheme } from '../lib/theme';

const kindName = (kind?: string) => ({ workout: 'Move', media: 'Work', author: 'Author', knowledge: 'Topic' }[kind ?? '']
  || (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Item'));

export function SubjectList({ groups, selected, change }: {
  groups: ReturnType<typeof catalog>; selected: Review[]; change: (next: Review[]) => void;
}) {
  const { c } = useTheme();
  const [open, expand] = useState<string[]>([]);
  const chosen = new Set(selected.map(sourceKey));
  function nextFor(reviews: Review[]) {
    const all = reviews.every(r => chosen.has(sourceKey(r)));
    const remaining = selected.filter(x => !reviews.some(r => sourceKey(r) === sourceKey(x)
      || (!all && !x.entry && !differentVideo(x.card, r.card))));
    return all ? remaining : [...remaining, ...reviews];
  }
  return <FlatList keyboardShouldPersistTaps="handled" data={groups} keyExtractor={g => g.key}
    ListEmptyComponent={<Text style={{ ...font.body, color: c.sub }}>No matching subjects. Try another name or filter.</Text>}
    renderItem={({ item }) => {
      const { key, name, reviews } = item;
      const checked = reviews.filter(r => chosen.has(sourceKey(r))).length;
      const all = checked === reviews.length;
      const next = nextFor(reviews);
      const disabled = !withinLimits(next);
      const expanded = open.includes(key);
      return <View style={{ backgroundColor: c.card, marginBottom: 10, borderRadius: 16, paddingHorizontal: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={'Select subject ' + name}
            accessibilityState={{ checked: all ? true : checked ? 'mixed' : false, disabled }} disabled={disabled}
            onPress={() => change(next)} style={{ flex: 1, flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 14 }}>
            <Ionicons name={all ? 'checkbox' : checked ? 'remove-circle' : 'square-outline'} size={22}
              color={checked ? c.accent : disabled ? c.faint : c.sub} />
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={{ ...font.callout, fontWeight: '700', color: disabled ? c.faint : c.text }}>{name}</Text>
              <Text numberOfLines={2} style={{ ...font.caption, color: c.sub }}>
                {kindName(reviews[0].entry?.kind)} · {reviews.slice(0, 2).map(reviewer).join(' / ')}
                {reviews.length > 2 ? ' +' + (reviews.length - 2) : ''}
              </Text>
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={'Choose sources for ' + name}
            accessibilityState={{ expanded }} onPress={() => expand(list => expanded ? list.filter(x => x !== key) : [...list, key])}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Text style={{ ...font.caption, fontWeight: '600', color: c.accent }}>
              {checked && !all ? checked + '/' : ''}{reviews.length} {reviews.length > 1 ? 'videos' : 'video'}
            </Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={c.accent} size={14} />
          </Pressable>
        </View>
        {expanded && reviews.map(r => {
          const isOn = chosen.has(sourceKey(r));
          const next = nextFor([r]);
          return <Pressable key={sourceKey(r)} accessibilityRole="checkbox" accessibilityLabel={'Include ' + r.card.title + ' for ' + name}
            disabled={!withinLimits(next)} accessibilityState={{ checked: isOn, disabled: !withinLimits(next) }}
            onPress={() => change(next)}
            style={{ marginLeft: 22, gap: 8, paddingVertical: 12, borderTopWidth: 1, borderColor: c.line, flexDirection: 'row' }}>
            <Ionicons name={isOn ? 'checkbox' : 'square-outline'} size={19} color={isOn ? c.accent : c.sub} />
            <View style={{ flex: 1, gap: 4 }}>
              {!!r.card.video.author && <Text style={{ ...font.sub, fontWeight: '600', color: c.text }}>{r.card.video.author}</Text>}
              <Text style={{ ...font.caption, color: c.sub }}>{r.card.title}</Text>
            </View>
          </Pressable>;
        })}
      </View>;
    }} />;
}
