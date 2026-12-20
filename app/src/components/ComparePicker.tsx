import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { FlatList, Image, Modal, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card, mediaUrl } from '../lib/api';
import { anchorSelection, differentVideo, mentions, subjects } from '../lib/comparison';
import { font, useTheme } from '../lib/theme';
import { comparisonSet } from '../lib/smartDefaults';
import { Selection } from './AskScope';
import { SubjectList } from './SubjectList';
import { catalog, groupReviews, reviewer, withinLimits } from '../lib/reviews';
import { Button, Pill } from './ui';

const title = (key: string) => key[0].toUpperCase() + key.slice(1).replace(/_/g, ' ');
const same = (a: Selection, b: Selection) => !differentVideo(a.card, b.card) && a.entry?.id === b.entry?.id;

export function ComparePicker({ cards, initial, close, select, fromVideo }: {
  fromVideo?: boolean;
  cards: Card[]; initial: Selection[]; close: () => void; select: (items: Selection[]) => void;
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const [suggested] = useState(() => fromVideo && initial.length === 1 && !initial[0].entry
    ? comparisonSet(initial[0].card).map(entry => ({ card: initial[0].card, entry })) : []);
  const [selected, setSelected] = useState<Selection[]>(() => suggested.length ? suggested : initial.map(anchorSelection)
    .filter((x, i, list) => list.findIndex(y => same(x, y)) === i));
  const [bySubject, switchMode] = useState(() => groupReviews(initial).length < initial.length);
  const [multiple, setMultiple] = useState(false);
  const [extras, setExtras] = useState<number[]>([]);
  const [expanded, setExpanded] = useState<number[]>(initial.filter(x => x.entry || initial.length === 1).map(x => x.card.id));
  const [query, search] = useState('');
  const [kind, filter] = useState('');
  const [collection, choose] = useState('');
  const [filters, show] = useState(false);
  const [only, limit] = useState(false);
  const term = query.toLowerCase().trim();
  const kinds = useMemo(() => Array.from(new Set(cards.flatMap(card => card.entries?.map(e => e.kind) ?? []))).sort(), [cards]);
  const collections = useMemo(() => Array.from(new Set(cards.flatMap(card => card.collections.map(x => x.name)))).sort(), [cards]);
  const options = useMemo(() => {
    const first = selected[0]?.card;
    const result = cards.filter(card => {
      if (only && first && card.id !== first.id) return false;
      if (collection && !card.collections.some(x => x.name === collection)) return false;
      if (kind && !card.entries?.some(e => e.kind === kind)) return false;
      return !term || [card.title, card.summary, ...card.tags, ...(card.entries ?? []).flatMap(e =>
        [e.name, e.kind, ...Object.values(e.fields)])].some(v => v?.toLowerCase().includes(term));
    });
    // Keep the proposed sources together while the user reviews or changes them.
    const order = new Map(initial.map((x, i) => [x.card.id, i]));
    if (first && !order.size) order.set(first.id, 0);
    return result.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  }, [cards, initial, selected, collection, kind, only, term]);

  const grouped = groupReviews(selected);
  const catalogItems = useMemo(() => catalog(cards.filter(card =>
    !collection || card.collections.some(c => c.name === collection))), [cards, collection]);
  const groupedOptions = catalogItems.filter(g =>
    (!multiple || g.reviews.length > 1) && (!kind || g.reviews[0].entry?.kind === kind) &&
    (!term || g.reviews.some(r => [r.entry?.name, r.entry?.fields.original_name, r.entry?.fields.works,
      r.card.title, reviewer(r)].some(v => v?.toLowerCase().includes(term)))));

  function toggle(target: Selection) {
    const already = selected.some(x => same(x, target));
    const rest = selected.filter(x => differentVideo(x.card, target.card)
      || (x.entry && target.entry && x.entry.id !== target.entry.id));
    const next = already ? rest : [...rest, target];
    if (!withinLimits(next)) return;
    setSelected(next);
    if (!next.length) limit(false);
  }

  function row(target: Selection) {
    const { card, entry } = target;
    const checked = selected.some(x => same(x, target));
    const replaces = selected.some(x => !differentVideo(x.card, card) && (!entry || !x.entry));
    const disabled = !checked && !replaces && !withinLimits([...selected, target]);
    return <Pressable key={entry?.id || 'whole'} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }}
      accessibilityLabel={entry ? 'Select item ' + entry.name : 'Select video ' + card.title}
      onPress={() => toggle(target)} disabled={disabled} style={{ flexDirection: 'row', alignItems: 'center',
        gap: 10, paddingVertical: 10, opacity: disabled ? 0.4 : 1 }}>
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={21} color={checked ? c.accent : c.sub} />
      {entry?.frame_url && <Image source={{ uri: mediaUrl(entry.frame_url) }} style={{ width: 46, height: 42, borderRadius: 8 }} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ ...font.callout, color: c.text }}>{entry ? entry.name : 'Whole video'}</Text>
        {entry && <Text style={{ ...font.caption, color: c.sub }}>{title(entry.kind)}{mentions(card, entry).length > 1 ? ' · ' + mentions(card, entry).length + ' mentions combined' : ''}</Text>}
      </View>
    </Pressable>;
  }

  return <Modal visible animationType="slide" onRequestClose={close}>
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ width: '100%', maxWidth: 680, alignSelf: 'center', flex: 1, padding: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ ...font.title, color: c.text, flex: 1 }}>Compare</Text>
          <Pill text="Cancel" onPress={close} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Pill text="Videos" selected={!bySubject} onPress={() => switchMode(false)} />
          <Pill text="Subjects" selected={bySubject} onPress={() => { limit(false); switchMode(true); }} />
          {bySubject && <Pill text="2+ videos" selected={multiple} onPress={() => setMultiple(!multiple)} />}
        </View>
        <Text style={{ ...font.sub, color: c.sub }}>{bySubject
          ? 'Select a subject to include its videos. Tap the count to choose sources. Up to 6 subjects and 12 sources.'
          : 'Choose videos or items. Use Subjects to combine the same item across videos.'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput accessibilityLabel="Search comparison" placeholder={bySubject ? 'Name, move, author or topic' : 'Search videos and items'} placeholderTextColor={c.sub}
            value={query} onChangeText={search} style={{ flex: 1, padding: 12, backgroundColor: c.card, color: c.text, borderRadius: 14, ...font.callout }} />
          <Pill text="Filters" icon="options-outline" selected={filters || !!kind || !!collection || only} onPress={() => show(!filters)} />
        </View>
        {filters && <>
          <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
            <Pill text="All types" selected={!kind} onPress={() => filter('')} />
            {kinds.map(k => <Pill key={k} text={title(k)} selected={kind === k} onPress={() => filter(k === kind ? '' : k)} />)}
          </ScrollView>
          <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
            <Pill text="All collections" selected={!collection} onPress={() => choose('')} />
            {collections.map(k => <Pill key={k} text={k} selected={collection === k} onPress={() => choose(k === collection ? '' : k)} />)}
          </ScrollView>
          {!bySubject && !!selected.length && <View style={{ alignItems: 'flex-start' }}>
            <Pill text="First video only" selected={only} onPress={() => limit(!only)} />
          </View>}
        </>}
        {!!suggested.length && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ ...font.sub, flex: 1, color: c.sub }}>Suggested from this video · {suggested.length} subjects</Text>
          <Pill text={selected.length ? 'Clear' : 'Restore'} onPress={() => { limit(false); setSelected(selected.length ? [] : suggested); }} />
        </View>}
        {!!selected.length && <ScrollView horizontal style={{ flexGrow: 0, flexShrink: 0, minHeight: 40 }} contentContainerStyle={{ gap: 8 }}>
          {grouped.map((g, i) => <Pressable key={g.key} accessibilityRole="button" accessibilityLabel={'Remove ' + g.name}
            onPress={() => { if (grouped.length === 1) limit(false); setSelected(selected.filter((_, j) => !g.indices.includes(j))); }} style={{ width: grouped.length === 2 ? (Math.min(width, 680) - 40) / 2 : 202,
              backgroundColor: c.accentSoft, padding: 9, borderRadius: 12,
              flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <Text numberOfLines={2} style={{ ...font.sub, color: c.accent, flex: 1 }}>{i + 1}. {g.name}{g.indices.length > 1 ? ' ×' + g.indices.length : ''}</Text>
            <Ionicons name="close" color={c.accent} size={15} />
          </Pressable>)}
        </ScrollView>}
        {bySubject ? <SubjectList groups={groupedOptions} selected={selected} change={setSelected} /> :
        <FlatList keyboardShouldPersistTaps="handled" data={options} keyExtractor={card => String(card.id)}
          ListEmptyComponent={<Text style={{ ...font.body, color: c.sub }}>No matches. Clear filters or change your search.</Text>}
          renderItem={({ item: card }) => {
            const entries = subjects(card).filter(e => !kind || e.kind === kind);
            const primary = entries.filter(e => !['tip', 'moment', 'knowledge', 'other'].includes(e.kind));
            const main = !kind && primary.length >= 2 ? primary : entries;
            const extra = entries.filter(e => !main.includes(e));
            const more = extras.includes(card.id);
            const group = main.map(entry => ({ card, entry }));
            const rest = selected.filter(x => differentVideo(x.card, card));
            const picked = group.every(t => selected.some(x => same(x, t)));
            const category = main.every(e => e.kind === main[0].kind) && main.length && ['product', 'place', 'recipe', 'workout'].includes(main[0].kind)
              ? (main[0].kind === 'workout' ? 'move' : main[0].kind) : 'item';
            const opened = expanded.includes(card.id);
            const cover = mediaUrl(card.frames[0]?.url || card.video.thumbnail_url);
            return <View style={{ backgroundColor: c.card, borderRadius: 16, paddingHorizontal: 14, paddingTop: 12, marginBottom: 10 }}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: opened }}
                accessibilityLabel={'Show items in ' + card.title} disabled={!entries.length}
                onPress={() => setExpanded(prev => opened ? prev.filter(id => id !== card.id) : [...prev, card.id])}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {cover && <Image source={{ uri: cover }} style={{ width: 68, height: 56, borderRadius: 10 }} />}
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }} numberOfLines={2}>{card.title}</Text>
                  <Text style={{ ...font.sub, color: c.accent }}>{opened ? 'Hide' : 'Choose'} {main.length} {category}{main.length === 1 ? '' : 's'}</Text>
                </View>
                <Ionicons name={opened ? 'chevron-up' : 'chevron-down'} size={18} color={c.accent} />
              </Pressable>
              {opened && <View style={{ marginTop: 10, borderTopWidth: 1, borderColor: c.line }}>
                {group.map(row)}
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', paddingVertical: 8 }}>
                  {group.length >= 2 && withinLimits([...rest, ...group]) && !picked &&
                    <Pill text={'Select all ' + group.length + ' ' + category + 's'} tone="accent"
                      onPress={() => setSelected([...rest, ...group])} />}
                  {!!extra.length && <Pill text={more ? 'Hide other items' : 'Other items (' + extra.length + ')'}
                    onPress={() => setExtras(prev => more ? prev.filter(x => x !== card.id) : [...prev, card.id])} />}
                </View>
                {more && extra.map(entry => row({ card, entry }))}
              </View>}
              <View style={opened ? { borderTopWidth: 1, borderColor: c.line } : {}}>{row({ card })}</View>
            </View>;
          }} />}
        <Button title={grouped.length < selected.length
          ? (grouped.length === 1 ? 'Compare ' + selected.length + ' videos' : 'Compare ' + grouped.length + ' subjects · ' + selected.length + ' sources')
          : 'Compare selected (' + selected.length + ')'} disabled={selected.length < 2} onPress={() => select(selected)} />
      </View>
    </SafeAreaView>
  </Modal>;
}
