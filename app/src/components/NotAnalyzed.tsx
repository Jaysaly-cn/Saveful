// Library > Not analyzed: videos imported (a list of links, or an account's favorites) that are not
// analyzed yet. Tap cards to pick them (or Select all), then analyze them in one go; they are
// processed one after another and move to Videos. Press and hold a card to open it.
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { ReactNode, useCallback, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';

import { COVER_RATIO, ItemCard } from './ItemCard';
import { Button, EmptyState, Skeleton, tap } from './ui';
import { api, Card } from '../lib/api';
import { planScope } from '../lib/plans';
import { font, Palette, useStyles, useTheme } from '../lib/theme';

const GAP = 10;
const PAD = 16;

export function NotAnalyzed({ top, tileW, columns, onQueued }: {
  top: ReactNode; tileW: number; columns: number; onQueued: () => void;
}) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [items, setItems] = useState<Card[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [queueError, setQueueError] = useState(false);
  const seq = useRef(0);
  const owner = useRef<string | undefined>(undefined);
  const query = q.trim();

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const scope = await planScope();
      if (n !== seq.current) return;
      if (owner.current !== scope) {
        owner.current = scope;
        setChosen(new Set()); setNotice(null); setQueueError(false); setItems(null);
        if (query) { setQ(''); return; }
      }
      const list = await api.list({ status: 'imported', q: query || undefined });
      if (scope !== await planScope() || n !== seq.current) return;
      setItems(list);
      setError(false);
      // forget picks that are no longer waiting (analyzed, deleted); a search keeps picks made in other searches
      if (!query) setChosen(cur => new Set([...cur].filter(id => list.some(x => x.id === id))));
    } catch {
      if (n === seq.current) { setError(true); setItems(cur => cur ?? []); }
    }
  }, [query]);

  useFocusEffect(useCallback(() => {
    const t = setTimeout(() => void load(), query ? 280 : 0);
    return () => { clearTimeout(t); seq.current++; };
  }, [load, query]));
  useFocusEffect(useCallback(() => () => {
    setItems(null); setQ(''); setError(false); setNotice(null); setQueueError(false);
  }, []));

  const list = items ?? [];
  const allOn = list.length > 0 && list.every(x => chosen.has(x.id));
  const toggle = (id: number) => setChosen(cur => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const analyze = async () => {
    if (busy || !chosen.size || !owner.current) return;
    const scope = owner.current;
    setBusy(true); setNotice(null); setQueueError(false);
    try {
      if (scope !== await planScope()) return;
      const r = await api.analyze([...chosen]);
      if (scope !== await planScope()) return;
      setChosen(new Set());
      setNotice(r.queued ? `${r.queued} video${r.queued === 1 ? '' : 's'} queued. Follow progress in Videos.`
        : 'Nothing new to queue. Check Videos for earlier requests.');
      onQueued();
      await load();
    } catch {
      if (owner.current === scope) setQueueError(true);
    }
    finally { setBusy(false); }
  };

  const rows: Card[][] = [];
  for (let i = 0; i < list.length; i += columns) rows.push(list.slice(i, i + columns));

  const header = (
    <View style={{ paddingBottom: 7 }}>
      {top}
      <View style={s.search}>
        <Ionicons name="search-outline" size={20} color={c.sub} />
        <TextInput style={s.input} editable={!busy} accessibilityLabel="Search imported videos" placeholder="Search imported titles"
          placeholderTextColor={c.sub} value={q} onChangeText={setQ} returnKeyType="search" maxLength={200} />
        {!!q && !busy && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQ('')}>
          <Ionicons name="close-circle" size={20} color={c.sub} />
        </Pressable>}
      </View>
      <View style={s.tools}>
        {list.length > 0 && (
          <Pressable accessibilityRole="button" disabled={busy} style={s.tool}
            onPress={() => {
              tap(); setNotice(null); setQueueError(false);
              setChosen(current => {
                const next = new Set(current);
                for (const item of list) {
                  if (allOn) next.delete(item.id);
                  else next.add(item.id);
                }
                return next;
              });
            }}>
            <Ionicons name={allOn ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={allOn ? c.accent : c.sub} />
            <Text style={s.toolText}>{allOn ? (query ? 'Clear results' : 'Clear') : `Select all ${list.length}`}</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" style={s.tool} onPress={() => { tap(); router.push('/import'); }}>
          <Ionicons name="download-outline" size={18} color={c.accent} />
          <Text style={[s.toolText, { color: c.accent }]}>Import more</Text>
        </Pressable>
      </View>
      {list.length > 0 && <Text style={s.hint}>Links saved. Select videos to analyze, or hold a card to open it.</Text>}
      {notice && (
        <View accessibilityLiveRegion="polite" style={s.notice}>
          <Ionicons name="checkmark-circle" size={18} color={c.accent} />
          <Text style={s.noticeText}>{notice}</Text>
        </View>
      )}
      {error && (
        <View style={s.error}>
          <Text accessibilityRole="alert" style={s.errorText}>Couldn’t load your imported videos. Check your connection or server in Settings.</Text>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void load()}><Text style={s.retry}>Retry</Text></Pressable>
        </View>
      )}
    </View>
  );

  const empty = error ? undefined : items === null ? (
    <View style={s.pair}>
      {Array.from({ length: columns }, (_, i) => <View key={i} style={{ width: tileW }}>
        <Skeleton style={{ height: tileW * COVER_RATIO, borderRadius: 16 }} />
        <Skeleton style={{ height: 14, marginTop: 10, width: '80%' }} />
      </View>)}
    </View>
  ) : (
    <EmptyState icon="cloud-download-outline" title={query ? 'Nothing here' : 'Nothing waiting'}
      text={query ? 'No imported video matches that search.'
        : 'Import the videos you already saved (a list of links, or your bilibili favorites) and pick which ones to analyze here.'}
      action={!query ? <Button title="Import saved videos" icon="download-outline" onPress={() => router.push('/import')} /> : undefined} />
  );

  return (
    <>
      <FlatList data={rows} keyExtractor={r => 'row-' + r[0].id} ListHeaderComponent={header} ListEmptyComponent={empty}
        keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: chosen.size ? (queueError ? 174 : 110) : 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 16 }} />}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={c.sub}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        renderItem={({ item: row }) => (
          <View style={s.pair}>{row.map(card => (
            <ItemCard key={card.id} card={card} width={tileW} selected={chosen.has(card.id)}
              compact={columns === 3}
              onPress={() => { if (!busy) { tap(); setNotice(null); setQueueError(false); toggle(card.id); } }}
              onLongPress={() => router.push({ pathname: '/item/[id]', params: { id: String(card.id) } })} />
          ))}</View>
        )} />
      {chosen.size > 0 && items !== null && (
        <View style={s.bar}>
          {queueError && <Text accessibilityRole="alert" style={{ ...font.sub, marginTop: 8, color: c.bad }}>
            Couldn’t confirm analysis. Check Videos or retry your selection here.
          </Text>}
          <Button title={`${queueError ? 'Retry analysis for' : 'Analyze'} ${chosen.size} video${chosen.size === 1 ? '' : 's'}`} icon={queueError ? 'refresh' : 'sparkles'}
            onPress={analyze} busy={busy} />
        </View>
      )}
    </>
  );
}

const styles = (c: Palette) => ({
  search: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginHorizontal: PAD, marginTop: 14,
    backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 14, paddingHorizontal: 12 },
  input: { flex: 1, minWidth: 0, ...font.callout, color: c.text, height: 46, outlineStyle: 'none' as any },
  tools: { flexDirection: 'row' as const, alignItems: 'center' as const, marginHorizontal: PAD, marginTop: 8 },
  tool: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 42 },
  toolText: { ...font.callout, fontWeight: '600' as const, color: c.text },
  hint: { ...font.sub, color: c.sub, marginHorizontal: PAD, marginBottom: 6 },
  notice: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginHorizontal: PAD, marginVertical: 8,
    backgroundColor: c.accentSoft, padding: 12, borderRadius: 14 },
  noticeText: { ...font.sub, color: c.accent, fontWeight: '500' as const, flex: 1 },
  error: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginHorizontal: PAD, marginTop: 12,
    backgroundColor: c.badSoft, padding: 12, borderRadius: 14 },
  errorText: { ...font.sub, color: c.bad, flex: 1 },
  retry: { ...font.callout, fontWeight: '600' as const, color: c.accent },
  pair: { flexDirection: 'row' as const, gap: GAP, paddingHorizontal: PAD },
  bar: { position: 'absolute' as const, left: 0, right: 0, bottom: 0, paddingHorizontal: PAD, paddingBottom: 16, paddingTop: 2,
    backgroundColor: c.bg, borderTopWidth: 1, borderTopColor: c.line },
});
