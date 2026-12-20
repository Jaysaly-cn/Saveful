import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';

import type { UnifiedRow } from '../lib/entryRows';
import { entryLabels } from '../lib/savedEntries';
import { font, useTheme } from '../lib/theme';
import { askAbout } from './EntryList';
import { Preview } from './VideoFrames';
import { Pill } from './ui';

function images({ card, saved, entry }: UnifiedRow) {
  if (!card || card.depth !== 'full') return [];
  const source = saved?.source;
  const proofs = source?.study?.lines.map(line => line.proof) || (source?.proof ? [source.proof] : []);
  if (proofs.length) {
    const paths = proofs.filter(p => p.startsWith('f')).map(p => card.frames[Number(p.slice(1))]?.url);
    return [...new Set(paths.filter(Boolean))].slice(0, 2);
  }
  if (entry?.source !== 'video' || entry.start_s == null || !entry.t) return [];
  const frame = card.frames.find(f => f.start_s === entry.start_s && f.t === entry.t);
  return frame ? [frame.url] : [];
}

type Props = { row: UnifiedRow; onEdit: () => void; onPlan: () => void; onOpen: () => void };

export function UnifiedEntry({ row, onEdit, onPlan, onOpen }: Props) {
  const { c } = useTheme();
  const { card, entry, saved } = row;
  const name = saved?.name || entry?.name;
  const author = saved?.author || card?.video.author;
  const title = saved?.source.title || card?.title || card?.video.title;
  const paths = images(row);
  const times = [...new Set(saved?.times.length ? saved.times : entry?.t ? [entry.t] : [])];
  const kind = entryLabels[row.kind];
  const detail = entry?.kind.replace(/_/g, ' ');
  const subtitle = saved?.source.study?.lines.map(l => l.label).join(' · ') || entry?.description || saved?.source.name;
  return (
    <View style={{ marginHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: c.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={1} style={{ ...font.sub, flex: 1, color: c.accent, fontWeight: '600' }}>
          {[kind, detail && detail !== row.kind && detail, ...times].filter(Boolean).join(' · ')}
        </Text>
        <Pressable accessibilityRole="button" onPress={onEdit}
          style={{ minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4 }}>
          <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} color={c.accent} size={17} />
          <Text style={{ ...font.callout, fontWeight: '600', color: c.accent }}>{saved ? 'Edit' : 'Save entry'}</Text>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={'Open ' + name} disabled={!card} onPress={onOpen}
        style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        {!!paths.length && <View style={{ gap: 4 }}>
          {paths.map(path => <Preview key={path} path={path} size={paths.length > 1 ? 56 : 84} />)}
        </View>}
        <View style={{ flex: 1, gap: 5 }}>
          <Text numberOfLines={2} style={{ ...font.headline, color: c.text }}>{name}</Text>
          {!!saved?.note && <Text numberOfLines={3} style={{ ...font.callout, color: c.text }}>{saved.note}</Text>}
          {!!subtitle && subtitle !== name && subtitle !== saved?.note && (
            <Text numberOfLines={saved?.note ? 2 : 3} style={{ ...font.callout, color: c.sub }}>{subtitle}</Text>
          )}
          <Text numberOfLines={2} style={{ ...font.sub, color: c.sub }}>{[author, title].filter(Boolean).join(' · ')}</Text>
          {!!saved?.collections.length && <Text numberOfLines={2} style={{ ...font.sub, color: c.accent }}>
            {saved.collections.join('  /  ')}
          </Text>}
        </View>
        {!!card && <Ionicons name="chevron-forward" size={16} color={c.sub} />}
      </Pressable>
      {card ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 12 }}>
          <Pill text="Add to plan" icon="add" tone="accent" onPress={onPlan} />
          <Pill text={entry ? 'Ask' : 'Ask video'} icon="sparkles-outline" onPress={() => askAbout(card, entry)} />
          {entry && !card.title_only && (
            <Pill text="Compare" icon="git-compare-outline" onPress={() => askAbout(card, entry, 'compare')} />
          )}
        </View>
      ) : <Text style={{ ...font.sub, color: c.warn, marginTop: 8 }}>Source changed or unavailable. Notes retained.</Text>}
    </View>
  );
}
