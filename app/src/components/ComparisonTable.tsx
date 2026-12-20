import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, Card, Comparison, CompareSource, mediaUrl } from '../lib/api';
import { anchorSelection, matrixRows, mentions, subjectTarget, videoColumn } from '../lib/comparison';
import { font, useTheme } from '../lib/theme';
import type { Selection } from './AskScope';
import { Pill } from './ui';
import { groupReviews } from '../lib/reviews';
import { SubjectMatrix } from './SubjectMatrix';

type Detail = { selection: Selection; label: string; value: string; sources: CompareSource[] };
const name = (s: Selection) => s.entry?.name || s.card.title;
const open = (card: Card, entryId?: string, source?: CompareSource) => router.push({ pathname: '/item/[id]',
  params: { id: String(card.id), version: card.source_version, entryId, moment: source?.t || undefined,
    proof: source?.proof || undefined } });

function Sources({ detail, close }: { detail: Detail; close: () => void }) {
  const { c } = useTheme();
  const { card, entry } = detail.selection;
  return <Modal visible animationType="slide" onRequestClose={close}>
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 18, flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 }}>
          <Text style={{ ...font.title, color: c.text, flex: 1 }}>{detail.label}</Text>
          <Pill text="Done" onPress={close} />
        </View>
        <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 40 }}>
          <Text style={{ ...font.headline, color: c.accent }}>{name(detail.selection)}</Text>
          <Text selectable style={{ ...font.body, color: c.text }}>{detail.value}</Text>
          {!!card.video.author && <Text style={{ ...font.callout, fontWeight: '600', color: c.text }}>{card.video.author}</Text>}
          <Text style={{ ...font.sub, color: c.sub }}>{card.title}</Text>
          {detail.sources.map((s, i) => {
            const frame = s.kind === 'frame' && s.proof ? card.frames[Number(s.proof.slice(1))] : null;
            return <View key={i} style={{ gap: 10, backgroundColor: c.card, padding: 15, borderRadius: 16 }}>
              <Text style={{ ...font.caption, color: c.sub }}>{{ point: 'Video note', frame: 'Frame description',
                transcript: 'Transcript · no verified time', overview: 'Video summary', entry: 'Saved item' }[s.kind]}</Text>
              {!!frame && <Image source={{ uri: mediaUrl(frame.url) }} style={{ width: '100%', height: 155, borderRadius: 10 }} resizeMode="contain" />}
              <Text selectable style={{ ...font.callout, color: c.text }}>{s.text}</Text>
              {!!(s.t || s.entry_id) && <View style={{ alignItems: 'flex-start' }}>
                <Pill text={s.t ? 'View moment · ' + s.t : 'View item'} icon="arrow-forward" tone="accent"
                  onPress={() => { close(); open(card, s.entry_id || entry?.id, s); }} />
              </View>}
            </View>;
          })}
        </ScrollView>
      </View>
    </SafeAreaView>
  </Modal>;
}

function localRows(scope: Selection[]): Comparison['rows'] {
  const targets = scope.map(({ card, entry }) => entry ? subjectTarget(card, entry) : videoColumn(card));
  return matrixRows(targets).map(row => ({
    label: row.label,
    cells: row.cells.map((cell, i) => {
      if (!cell.value) return null;
      const { card, entry } = targets[i];
      const sources: CompareSource[] = cell.evidence.map(p => ({ kind: p.proof.startsWith('f') ? 'frame' : 'point',
        text: p.text, proof: p.proof, t: p.t, entry_id: null }));
      if (entry.id) {
        for (const part of mentions(card, entry)) {
          const text = row.key === '_description' ? part.description : part.fields[row.key];
          if (text) sources.push({ kind: 'entry', text: part.name + ' · ' + text, entry_id: part.id, t: null, proof: null });
        }
      }
      return { value: cell.value, sources };
    }),
  }));
}

export function ComparisonTable({ scope, add, clear }: {
  scope: Selection[]; add: (x: Selection) => void; clear: (i: number) => void;
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const items = useMemo(() => scope.map(anchorSelection), [scope]);
  const [result, setResult] = useState<Comparison>();
  const [retry, setRetry] = useState(0);
  const [focus, setFocus] = useState('');
  const [detail, inspect] = useState<Detail>();
  const [offset, scroll] = useState(0);
  const [extra, setExtra] = useState(false);
  const [raw, showRaw] = useState(false);
  const [different, onlyDifferences] = useState(false);
  const [video, setVideo] = useState(false);
  const local = useMemo(() => localRows(items), [items]);
  const videos = Array.from(new Map(items.map(x => [x.card.id, x.card])).values());
  const count = Math.min(items.length, width >= 375 ? 3 : 2);
  const first = Math.min(offset, items.length - count);
  const visible = items.slice(first, first + count);
  const shared = videos.length === 1;
  const grouped = groupReviews(items).length < items.length;
  const remote = result?.mode === 'ai';
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.compare(items.map(({ card, entry }) => ({ item_id: card.id, entry_id: entry?.id,
        source_version: card.source_version, compare: true })))
        .then(data => { if (active) setResult(data); })
        .catch(() => { if (active) setResult({ mode: 'local', rows: [] }); });
    }, 120);
    return () => { active = false; clearTimeout(timer); };
  }, [items, retry]);
  const all = remote && !raw ? result.rows : local;
  const changes = all.filter(row => new Set(row.cells.map(cell => cell?.value.trim().toLowerCase())).size > 1);
  const rows = different && changes.length ? changes : [...changes, ...all.filter(r => !changes.includes(r))];
  const short = items.map(x => x.entry?.kind === 'workout' ? name(x).replace(/\s*\([^)]+\)$/, '') : name(x));
  const ordered = focus ? [...rows.filter(row => row.label === focus), ...rows.filter(row => row.label !== focus)] : rows;
  const label = ordered[0]?.label;
  function rowContent(row: Comparison['rows'][number], index: number) {
    return <View key={row.label} style={{ gap: 7, borderTopColor: c.line, borderTopWidth: 1, paddingTop: 10 }}>
      <Text style={{ ...font.sub, color: c.sub, fontWeight: '600' }}>{row.label}</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {visible.map((x, i) => {
          const cell = row.cells[i + first];
          const timed = cell?.sources.find(s => s.t);
          return <View key={i} style={{ flex: 1, gap: 5 }}>
            {index >= 2 && <Text numberOfLines={2} style={{ ...font.caption, fontWeight: '600', color: c.sub }}>
              {new Set(short).size === items.length ? short[first + i] : name(x)}
            </Text>}
            <Text selectable style={{ ...font.sub, color: cell ? c.text : c.faint, lineHeight: 19 }}>{cell?.value || 'Not stated'}</Text>
            {cell && !!cell.sources.length && <Pressable accessibilityRole="button"
              accessibilityLabel={'Sources for ' + name(x) + ' · ' + row.label}
              onPress={() => inspect({ selection: x, label: row.label, ...cell })}
              style={{ flexDirection: 'row', gap: 4, alignItems: 'center', minHeight: 30 }}>
              <Ionicons name={timed ? 'time-outline' : 'document-text-outline'} color={c.accent} size={14} />
              <Text style={{ ...font.caption, flexShrink: 1, color: c.accent, fontWeight: '600' }}>
                {timed?.t || 'Source'}{cell.sources.length > 1 ? ' +' + (cell.sources.length - 1) : ''}
              </Text>
            </Pressable>}
          </View>;
        })}
      </View>
    </View>;
  }

  return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      {!result ? <ActivityIndicator size="small" color={c.accent} /> :
        <Ionicons name={remote ? 'sparkles' : 'list'} size={16} color={c.accent} />}
      <Text style={{ ...font.sub, color: c.sub, flex: 1 }}>{!result ? 'Showing saved details while AI compares the videos…'
        : remote ? (raw ? 'Saved details from each object' : result.partial ? 'AI comparison · source text shortened' : 'AI comparison · tap a source to verify')
        : 'Saved details only. AI comparison unavailable.'}</Text>
      {remote && <Pill text={raw ? 'AI comparison' : 'Saved details'} onPress={() => { showRaw(!raw); setFocus(''); }} />}
      {!!result && !remote && <Pill text="Retry" onPress={() => { setResult(undefined); setRetry(n => n + 1); }} />}
    </View>
    {grouped ? <SubjectMatrix rows={all} items={items} inspect={inspect} clear={clear} add={add}
      view={x => open(x.card, x.entry?.id)} /> : <>
    {shared && <Text numberOfLines={2} style={{ ...font.caption, color: c.sub }}>{videos[0].title}</Text>}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {changes.length > 0 && changes.length < all.length && <Pill text="Differences only" icon="filter-outline"
        selected={different} onPress={() => onlyDifferences(!different)} />}
      {rows.map(row => <Pill key={row.label} text={row.label} selected={row.label === label} onPress={() => setFocus(row.label)} />)}
    </ScrollView>
    {count < items.length && <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <Text style={{ ...font.sub, flex: 1, color: c.sub }}>Columns {first + 1}–{first + count} of {items.length}</Text>
      {[-1, 1].map(d => {
        const disabled = first + d < 0 || first + d + count > items.length;
        return <Pressable key={d} accessibilityRole="button" disabled={disabled}
          accessibilityLabel={d === 1 ? 'Next column' : 'Previous column'}
          style={{ backgroundColor: c.fill, padding: 8, borderRadius: 14 }} onPress={() => scroll(first + d)}>
          <Ionicons name={d === 1 ? 'chevron-forward' : 'chevron-back'} size={18} color={disabled ? c.faint : c.accent} />
        </Pressable>;
      })}
    </View>}
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {visible.map((x, i) => <View key={i} style={{ flex: 1, gap: 5 }}>
        <Pressable accessibilityRole="button" style={{ flex: 1, gap: 4 }} onPress={() => open(x.card, x.entry?.id)}>
          <Text style={{ ...font.callout, color: c.text, fontWeight: '700' }} numberOfLines={4}>
            {new Set(short).size === items.length ? short[first + i] : name(x)}
          </Text>
          {!shared && x.entry && <Text style={{ ...font.caption, color: c.sub }} numberOfLines={2}>{x.card.title}</Text>}
        </Pressable>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {!!x.entry && <Pressable accessibilityRole="button" accessibilityLabel={'Add ' + name(x) + ' to plan'}
            onPress={() => add(x)} style={{ minHeight: 32, justifyContent: 'center', flex: 1 }}>
            <Text style={{ ...font.caption, color: c.accent }}>+ Plan</Text></Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel={'Remove ' + name(x)} onPress={() => clear(first + i)} hitSlop={5}>
            <Ionicons name="close-circle" size={18} color={c.faint} />
          </Pressable>
        </View>
      </View>)}
    </View>
    {ordered.slice(0, extra ? undefined : 6).map(rowContent)}
    {rows.length > 6 && <Pill text={extra ? 'Show fewer details' : 'All ' + rows.length + ' dimensions'} onPress={() => setExtra(!extra)} />}
    </>}
    <Pill text={video ? 'Hide video context' : 'Browse video context'} icon="film-outline" onPress={() => setVideo(!video)} />
    {video && videos.map(card => <View key={card.id} style={{ gap: 8 }}>
      <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }}>{card.title}</Text>
      <Text style={{ ...font.sub, color: c.sub }}>{card.summary}</Text>
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
        {card.frames.map((frame, i) => frame.t && <Pressable key={i} accessibilityRole="button"
          accessibilityLabel={'Video frame at ' + frame.t} onPress={() => open(card, undefined, {
            t: frame.t, proof: 'f' + i, kind: 'frame', entry_id: null, text: frame.caption,
          })}>
          <Image source={{ uri: mediaUrl(frame.url) }} style={{ width: 84, height: 58, borderRadius: 9 }} />
          <Text style={{ ...font.caption, color: c.accent }}>{frame.t}</Text>
        </Pressable>)}
      </ScrollView>
      <Pill text="View all moments" onPress={() => open(card)} />
    </View>)}
    {!!detail && <Sources detail={detail} close={() => inspect(undefined)} />}
  </View>;
}
