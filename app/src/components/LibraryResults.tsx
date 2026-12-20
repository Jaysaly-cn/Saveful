import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Card } from '../lib/api';
import { font, Palette, useStyles, useTheme } from '../lib/theme';
import { LibraryImage, videoTitle } from './ItemCard';
import { askAbout } from './EntryList';

type Hit = NonNullable<Card['matches']>[number];
const reasons = { visual: 'In the frame', note: 'Your notes', point: 'Key point', video: 'Video', entry: 'Entry' };

function open(card: Card, hit?: Hit, entryId = hit?.entry_id) {
  if (hit?.strength === 'related' || hit?.strength === 'overview') entryId = undefined;
  const exact = hit?.strength !== 'related' && hit?.strength !== 'overview' && card.depth === 'full' && !!hit?.t;
  router.push({ pathname: '/item/[id]', params: { id: String(card.id), version: card.source_version, created: card.created_at,
    ...(entryId ? { entryId } : {}), ...(exact ? { moment: hit.t, proof: hit.proof } : {}) } });
}

export function SearchResult({ card }: { card: Card }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const hits = card.matches?.slice(0, 3) ?? [];
  const primary = hits[0];
  return (
    <View style={s.group}>
      <Pressable accessibilityRole="button" style={s.heading} onPress={() => open(card, hits[0])}>
        {!hits.length && <LibraryImage card={card} width={88} height={70} />}
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={2}>{videoTitle(card)}</Text>
          {card.depth === 'caption' ? <Text style={s.source}>Caption only</Text>
            : !hits.length && <Text style={s.source}>Video match</Text>}
        </View>
        <Ionicons name="chevron-forward" color={c.sub} size={17} />
      </Pressable>
      {(expanded ? hits : hits.slice(0, 1)).map((hit, index) => (
        <Pressable key={index} accessibilityRole="button" style={s.row} onPress={() => open(card, hit)}>
          {!!hit.t && <LibraryImage card={card} frame={hit.frame_url} time={hit.t} width={index ? 96 : 118} height={index ? 76 : 96} />}
          <View style={{ flex: 1 }}>
            <Text style={s.kind}>{hit.strength === 'related' ? 'Related only · no exact match'
              : hit.strength === 'overview' ? 'Overview · no exact time'
              : (index ? '' : 'Best moment · ') + (hit.kind ? reasons[hit.kind] : 'Video match')}</Text>
            <Text numberOfLines={4} style={s.body}>{hit.text}</Text>
            {!!hit.terms?.length && <Text style={s.source} numberOfLines={2}>Matched {hit.terms.join(', ')}</Text>}
          </View>
        </Pressable>
      ))}
      {(!primary?.t || primary.strength === 'related' || primary.strength === 'overview') && !card.title_only &&
        (card.status === 'done' || card.status === 'partial') && <Pressable accessibilityRole="button"
          style={{ minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 6 }} onPress={() => askAbout(card)}>
          <Ionicons name="chatbubble-outline" size={16} color={c.accent} />
          <Text style={{ ...font.callout, color: c.accent }}>Ask about this video</Text>
        </Pressable>}
      {hits.length > 1 && primary?.strength !== 'related' && <Pressable accessibilityRole="button"
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 12, minHeight: 42 }}>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.accent} />
        <Text style={{ ...font.sub, color: c.accent }}>{expanded ? 'Show less' : 'More from this video (' + (hits.length - 1) + ')'}</Text>
      </Pressable>}
    </View>
  );
}

const styles = (c: Palette) => ({
  group: { marginHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderColor: c.line },
  heading: { flexDirection: 'row' as const, gap: 10, alignItems: 'center' as const, paddingVertical: 5 },
  row: { flexDirection: 'row' as const, gap: 12, marginTop: 10 },
  title: { ...font.headline, color: c.text, lineHeight: 22, fontWeight: '700' as const },
  kind: { ...font.sub, color: c.accent, fontWeight: '600' as const, marginBottom: 3, textTransform: 'capitalize' as const },
  body: { ...font.callout, color: c.text, marginTop: 3 },
  source: { ...font.sub, color: c.sub, marginTop: 5 },
});
