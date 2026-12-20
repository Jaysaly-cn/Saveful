import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { Card, Entry, mediaUrl } from '../lib/api';
import { fmtDuration } from '../lib/platform';
import { font, Palette, useStyles, useTheme } from '../lib/theme';
import { entryItem, planKey } from '../lib/planSources';
import { useSavedEntries } from '../lib/savedStorage';
import { SavedEntryEditor } from './SavedEntryEditor';
import { PlanPicker } from './PlanPicker';
import { Preview, previewOf } from './VideoFrames';
import { Button, Panel, Pill } from './ui';

const sources = { video: 'Video', caption: 'Caption only', summary: 'Summary · Verify in original' };
const label = (key: string) => key.replace(/_/g, ' ').replace(/^\w/, ch => ch.toUpperCase());

/** question: ask it right away (e.g. one suggested by the video's recap). */
export function askAbout(card: Card, entry?: Entry, mode: 'ask' | 'compare' = 'ask', question?: string) {
  router.push({ pathname: '/(tabs)/ask', params: {
    itemId: String(card.id), ...(entry && { entryId: entry.id }), mode, nonce: String(Date.now()),
    ...(question && { query: question }),
  } });
}

type Props = { card: Card; entryId?: string; open: (url: string | null) => void };

export function EntryList({ card, entryId, open }: Props) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const entries = card.entries ?? [];
  const target = entries.find(e => e.id === entryId);
  const ordered = target ? [target, ...entries.filter(e => e !== target)] : entries;
  const [expanded, setExpanded] = useState(entryId ?? (entries.length === 1 ? entries[0].id : null));
  const [all, setAll] = useState(false);
  const shown = all ? ordered : ordered.slice(0, 3);

  return (
    <Panel title={`Highlights (${entries.length})`} icon="layers-outline">
      {entryId && !target && <Text style={s.meta}>This highlight is no longer available.</Text>}
      {shown.map(entry => {
        const active = expanded === entry.id;
        const source = card.depth === 'caption' ? 'caption' : entry.source;
        const time = source === 'video' && (entry.t || (entry.start_s != null && entry.start_s >= 0
          ? fmtDuration(Math.floor(entry.start_s)) ?? '0:00' : null));
        return (
          <View key={entry.id} style={[s.row, active && { borderTopColor: c.accent }]}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: active }}
              style={s.head} onPress={() => setExpanded(active ? null : entry.id)}>
              {!active && <Preview path={previewOf(card, entry)} size={62} />}
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.meta}>
                  {time && <Text style={s.time}>{time}  </Text>}
                  {label(entry.kind)} · {sources[source]}
                </Text>
                <Text style={s.name} numberOfLines={active ? undefined : 2}>{entry.name}</Text>
              </View>
              <Ionicons name={active ? 'chevron-up' : 'chevron-down'} size={18} color={c.sub} />
            </Pressable>
            {active && <EntryDetails card={card} entry={entry} video={source === 'video'} open={open} />}
          </View>
        );
      })}
      {entries.length > 3 && (
        <Pressable accessibilityRole="button" style={s.head} onPress={() => {
          if (all && !ordered.slice(0, 3).some(e => e.id === expanded)) setExpanded(null);
          setAll(!all);
        }}>
          <Text style={s.time}>{all ? 'Show fewer' : `Show all ${entries.length} highlights`}</Text>
        </Pressable>
      )}
    </Panel>
  );
}

function EntryDetails({ card, entry, open, video }: Props & { entry: Entry; video: boolean }) {
  const s = useStyles(styles);
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState(false);
  const { entries } = useSavedEntries();
  const source = entryItem(card, entry);
  const saved = entries?.find(record => planKey(record.source) === planKey(source));
  const [failed, setFailed] = useState(false);
  const match = video && entry.frame_url ? card.frames.find(f => f.url === entry.frame_url
    && f.start_s === entry.start_s && f.t === entry.t) : undefined;
  const frame = match?.url;
  const url = video ? entry.open_url || card.open_url : card.open_url || entry.open_url;
  return (
    <View style={{ gap: 10, paddingBottom: 14 }}>
      {!!frame && !failed && (
        <View style={{ gap: 4 }}>
          <Image source={{ uri: mediaUrl(frame) }} style={s.frame} resizeMode="contain"
            accessibilityLabel={match?.caption || 'Video frame'} onError={() => setFailed(true)} />
          <Text style={s.meta}>Video frame
            {match && match.t ? ` · ${match.t}` : ''}</Text>
          {!!match?.caption && match.caption !== entry.description && <Text style={s.meta}>{match.caption}</Text>}
        </View>
      )}
      {!!entry.description && entry.description !== entry.name && <Text selectable style={s.body}>{entry.description}</Text>}
      {Object.entries(entry.fields).map(([key, value]) => value.trim() ? (
        <View key={key}>
          <Text style={s.meta}>{label(key)}</Text>
          <Text selectable style={s.body}>{value}</Text>
        </View>
      ) : null)}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button title={saved ? 'Edit saved' : 'Save entry'}
          icon={saved ? 'bookmark' : 'bookmark-outline'} onPress={() => setEditing(true)} /></View>
        <View style={{ flex: 1 }}><Button title="Add to plan" kind="secondary" icon="add" onPress={() => setPicker(true)} /></View>
      </View>
      {editing && <SavedEntryEditor card={card} source={source} existing={saved} onClose={() => setEditing(false)}
        onSaved={() => setEditing(false)} />}
      <View style={s.actions}>
        <Pill text="Ask about this" icon="chatbubble-outline" onPress={() => askAbout(card, entry)} />
        <Pill text="Compare" icon="git-compare-outline" onPress={() => askAbout(card, entry, 'compare')} />
        {!!url && <Pill text="Open original" icon="open-outline" onPress={() => open(url)} />}
      </View>
      <PlanPicker card={card} entry={entry} visible={picker} onClose={() => setPicker(false)} />
    </View>
  );
}

const styles = (c: Palette) => ({
  row: { borderTopWidth: 1, borderTopColor: c.line },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 14 },
  meta: { ...font.sub, color: c.sub },
  time: { ...font.callout, color: c.accent, fontWeight: '600' as const },
  name: { ...font.headline, color: c.text },
  body: { ...font.body, color: c.text },
  actions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  frame: { width: '100%' as const, height: 210, borderRadius: 16, backgroundColor: c.fill },
});
