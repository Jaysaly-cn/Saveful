import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { Comparison, CompareSource } from '../lib/api';
import { groupReviews, Review, reviewer, statements } from '../lib/reviews';
import { font, useTheme } from '../lib/theme';
import { Pill } from './ui';

type Props = {
  rows: Comparison['rows']; items: Review[];
  inspect: (detail: { selection: Review; label: string; value: string; sources: CompareSource[] }) => void;
  add: (x: Review) => void; clear: (index: number) => void; view: (x: Review) => void;
};

const rank = (name: string) => /source focus|reviewer take|main point/i.test(name) ? 0
  : /caveat|limitation|criticism/i.test(name) ? 1 : /price|cost/i.test(name) ? 2 : 3;

export function SubjectMatrix({ rows, items, inspect, add, clear, view }: Props) {
  const { c } = useTheme();
  const [page, changePage] = useState(0);
  const [focus, choose] = useState('');
  const [manage, toggle] = useState(false);
  const groups = groupReviews(items);
  const shown = groups.slice(page, page + 2);
  const ordered = [...rows].sort((a, b) => rank(a.label) - rank(b.label));
  const top = ordered.find(r => r.label === focus) || ordered[0];
  const labels = ordered.filter(r => r !== top);
  const distinct = (i: number) => items.some((v, j) => i !== j && v.card.id !== items[i].card.id &&
    reviewer(v) === reviewer(items[i])) ? reviewer(items[i]) + ' · ' + items[i].card.title : reviewer(items[i]);

  return <View style={{ gap: 12 }}>
    <ScrollView horizontal contentContainerStyle={{ gap: 6 }} showsHorizontalScrollIndicator={false}>
      {ordered.map(row => <Pill key={row.label} text={row.label} selected={row === top} onPress={() => choose(row.label)} />)}
    </ScrollView>
    {groups.length > 2 && <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
      <Text style={{ flex: 1, ...font.sub, color: c.sub }}>Subjects {page + 1}–{page + 2} of {groups.length}</Text>
      {[-1, 1].map(d => {
        const disabled = page + d < 0 || page + d + 2 > groups.length;
        return <Pressable key={d} accessibilityRole="button" disabled={disabled} accessibilityLabel={d === 1 ? 'Next subject' : 'Previous subject'}
          onPress={() => changePage(page + d)} style={{ backgroundColor: c.fill, borderRadius: 14, padding: 9 }}>
          <Ionicons name={d === 1 ? 'chevron-forward' : 'chevron-back'} size={18} color={disabled ? c.faint : c.accent} />
        </Pressable>;
      })}
    </View>}
    <View style={{ flexDirection: 'row', gap: 16 }}>
      {shown.map(g => <Pressable key={g.key} accessibilityRole="button"
        accessibilityLabel={'Manage sources for ' + g.name} onPress={() => toggle(!manage)} style={{ flex: 1, gap: 4 }}>
        <Text style={{ ...font.callout, fontWeight: '700', color: c.text }}>{g.name}</Text>
        <Text style={{ ...font.caption, color: c.accent }}>{g.indices.length} {g.indices.length === 1 ? 'video' : 'videos'} {manage ? '▴' : '▾'}</Text>
      </Pressable>)}
    </View>
    {manage && shown.map(g => <View key={g.key} style={{ backgroundColor: c.bg, borderRadius: 14, gap: 10, padding: 12 }}>
      <Text style={{ ...font.sub, fontWeight: '700', color: c.sub }}>{g.name}</Text>
      {g.indices.map(i => <View key={i} style={{ gap: 6 }}>
        <Pressable accessibilityRole="button" onPress={() => view(items[i])}>
          <Text style={{ ...font.sub, fontWeight: '600', color: c.text }}>{reviewer(items[i])}</Text>
          <Text style={{ ...font.caption, color: c.accent }}>{items[i].card.title} ↗</Text>
        </Pressable>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {!!items[i].entry && <Pill text="To plan" icon="add" onPress={() => add(items[i])} />}
          <Pill text="Remove source" onPress={() => clear(i)} />
        </View>
      </View>)}
    </View>)}
    {(top ? [top, ...labels] : []).map((row, index) => <View key={row.label}
      style={{ borderTopWidth: 1, borderTopColor: c.line, gap: 8, paddingTop: 10 }}>
      <Text style={{ ...font.sub, fontWeight: '700', color: c.text }}>{row.label}</Text>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        {shown.map(g => {
          const claims = statements(row.cells, g);
          const missing = g.indices.filter(i => !row.cells[i]);
          return <View key={g.key} style={{ flex: 1, gap: 10 }}>
            {index > 0 && shown.length > 1 && <Text style={{ ...font.caption, color: c.sub, fontWeight: '600' }}>{g.name}</Text>}
            {claims.map(claim => <View key={claim.indices[0]} style={{ gap: 4 }}>
              {claim.indices.length > 1 && <Text style={{ ...font.caption, fontWeight: '600', color: c.good }}>
                Reported in {claim.indices.length} videos
              </Text>}
              <Text selectable style={{ ...font.callout, lineHeight: 20, color: c.text }}>{claim.value}</Text>
              {claim.indices.map(i => {
                const cell = row.cells[i]!;
                const time = cell.sources.find(s => s.t)?.t;
                return <Pressable key={i} accessibilityRole="button" disabled={!cell.sources.length}
                  accessibilityLabel={g.name + ' · ' + row.label + ' · ' + distinct(i)}
                  onPress={() => inspect({ selection: items[i], label: row.label, ...cell })}
                  style={{ minHeight: 31, gap: 3, backgroundColor: c.accentSoft, flexDirection: 'row', alignItems: 'center',
                    borderRadius: 9, paddingVertical: 6, paddingHorizontal: 7 }}>
                  <Text style={{ flex: 1, color: c.accent, ...font.caption }} numberOfLines={2}>{distinct(i)}{time ? ' · ' + time : ''}</Text>
                  <Ionicons name="chevron-forward" color={c.accent} size={12} />
                </Pressable>;
              })}
            </View>)}
            {!!missing.length && <Text style={{ ...font.caption, color: c.faint }}>
              {claims.length ? 'Not stated by ' + missing.map(distinct).join(', ') : 'Not stated'}
            </Text>}
          </View>;
        })}
      </View>
    </View>)}
  </View>;
}
