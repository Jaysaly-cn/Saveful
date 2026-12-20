import { Reveal } from '../../components/Motion';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { COVER_RATIO, ItemCard } from '../../components/ItemCard';
import { Filter, useLibraryData } from '../../components/LibraryData';
import { SearchResult } from '../../components/LibraryResults';
import { ContinueLast } from '../../components/ContinueLast';
import { useRecall } from '../../components/useRecall';
import { remainingMatches } from '../../lib/recallRows';
import { NotAnalyzed } from '../../components/NotAnalyzed';
import { CollectionFilter } from '../../components/CollectionFilter';
import { EntryFilters } from '../../components/EntryFilters';
import { UnifiedEntry } from '../../components/UnifiedEntry';
import { SavedEntryEditor } from '../../components/SavedEntryEditor';
import { StudyFlow } from '../../components/StudyFlow';
import { useEntryLibrary } from '../../components/useEntryLibrary';
import { mixedCollections, collectionKey } from '../../lib/mixedCollections';
import type { UnifiedRow } from '../../lib/entryRows';
import { SortMenu } from '../../components/SortMenu';
import { Order, sortSaves } from '../../lib/libraryOrder';
import { SampleMoment } from '../../components/SampleMoment';
import { Button, EmptyState, GradientFill, PressableScale, Skeleton, tap } from '../../components/ui';
import { api, Card, isProcessing } from '../../lib/api';
import { font, Palette, useStyles, useTheme } from '../../lib/theme';

const views = ['Videos', 'Entries', 'Not analyzed'] as const;
const VIEW_ICON = { Videos: 'film-outline', Entries: 'layers-outline', 'Not analyzed': 'cloud-download-outline' } as const;
type Row = { key: string } & (
  | { kind: 'pair'; cards: Card[] }
  | { kind: 'result'; card: Card }
  | { kind: 'entry'; item: UnifiedRow }
);

const ALL: Filter = { kind: 'all' };
const GAP = 10;
const PAD = 16;

export default function Library() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const contentW = Math.min(width, 560);
  const [compact, setCompact] = useState(false);
  const columns = compact ? 3 : 2;
  const tileW = (contentW - PAD * 2 - GAP * (columns - 1)) / columns;
  const params = useLocalSearchParams<{ view?: string; nonce?: string }>();
  const handled = useRef<string>('');
  const list = useRef<FlatList<Row>>(null);
  const [scrolled, setScrolled] = useState(false);
  const [view, setView] = useState<typeof views[number]>('Videos');
  const [searches, setSearches] = useState({ Videos: '', Entries: '', 'Not analyzed': '' });
  const q = searches[view];
  const setQ = (text: string) => setSearches(prev => ({ ...prev, [view]: text }));
  const [focused, setFocused] = useState(false);
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [orders, setOrders] = useState<Record<typeof view, Order>>({ Videos: 'auto', Entries: 'auto', 'Not analyzed': 'auto' });
  // How many imported videos wait to be analyzed (shown on the tab). Other screens open that tab with ?view=imported.
  const [waiting, setWaiting] = useState(0);
  const countWaiting = useCallback(() => { api.counts().then(n => setWaiting(n.imported)).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => { countWaiting(); }, [countWaiting]));
  const order = orders[view];
  const query = q.trim();
  const all = filter.kind === 'all';
  const entriesView = view === 'Entries';
  // Personal notes are local. A remote search or video-only folder must not prune their sources.
  const { items: results, catalog, cols, error, expansion, deepBusy: videoBusy, refreshing, load } =
    useLibraryData(entriesView ? '' : query, entriesView ? ALL : filter);
  const guides = useMemo(() => results?.filter(card => card.guide?.steps.length) ?? [], [results]);
  const items = useMemo(() => filter.kind === 'guides' && results ? guides
    : entriesView && filter.kind === 'review' && results ? results.filter(card => card.collections.some(col => !col.confirmed))
    : results, [entriesView, filter, guides, results]);
  const library = useEntryLibrary(entriesView, items, filter, query, order);
  const deepBusy = entriesView ? library.busy : videoBusy;
  const extraTerms = entriesView ? library.terms : expansion?.terms;
  const processing = items?.filter(i => isProcessing(i.status)).length ?? 0;
  const folder = filter.kind === 'collection' ? filter.name : undefined;
  const saved = library.entries || [];
  const group = folder ? mixedCollections(cols, saved).find(g => collectionKey(g.name) === collectionKey(folder)) : undefined;
  const personal = useRecall(view === 'Videos', library.entries, library.scope, catalog, items, filter, query, order, extraTerms);
  const rows = useMemo<Row[]>(() => {
    // Don't present still-loading sources as broken. Offline notes stay available after a failed load.
    if (entriesView && !items && !error) return [];
    if (entriesView) return library.rows.map(item => ({ key: item.key, kind: 'entry' as const, item }));
    if (!items && !error) return [];
    const sorted = sortSaves((items || []).map(card => ({ card })), order, !!query).map(x => x.card);
    if (query) return [
      ...personal.map(item => ({ key: item.key, kind: 'entry' as const, item })),
      ...remainingMatches(sorted, personal).map(card => ({ key: 'result-' + card.id, kind: 'result' as const, card })),
    ];
    const pairs: Row[] = [];
    for (let i = 0; i < sorted.length; i += columns) {
      pairs.push({ key: 'pair-' + sorted[i].id, kind: 'pair', cards: sorted.slice(i, i + columns) });
    }
    return pairs;
  }, [columns, items, order, query, entriesView, library.rows, error, personal]);

  const save = () => router.push('/save');
  const top = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const selectFilter = (next: Filter) => {
    setFilter(next);
    if (next.kind === 'collection') {
      const selected = mixedCollections(cols, saved).find(g => collectionKey(g.name) === collectionKey(next.name));
      if (selected?.entries && !selected.videos) setView('Entries');
      if (selected?.videos && !selected.entries) setView('Videos');
    }
    top();
  };
  const clear = () => {
    setFilter(ALL);
    setQ('');
    library.select(false);
    top();
  };
  const selectEntries = library.select;
  const key = params.view && [params.view, params.nonce].join(':');
  useFocusEffect(useCallback(() => {
    if (!key || key === handled.current) return;
    handled.current = key;
    if (params.view === 'imported') { setView('Not analyzed'); return; }
    if (params.view !== 'saved' && params.view !== 'entries') return;
    setView('Entries');
    setFilter(ALL);
    setSearches(prev => ({ ...prev, Entries: '' }));
    selectEntries(params.view === 'saved');
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [key, params.view, selectEntries]));

  const brandBar = <>
      <View style={s.masthead}>
        <View style={s.logo}>
          <Ionicons name="bookmark" size={32} color={c.accent} />
          <Ionicons name="play" size={12} color={c.onAccent} style={{ position: 'absolute', top: 8, left: 11 }} />
        </View>
        <Text accessibilityRole="header" style={s.brand}>Saveful</Text>
        {view !== 'Entries' && !query && (
          <Pressable accessibilityRole="button" accessibilityLabel={compact ? 'Show two columns' : 'Show three columns'}
            style={s.layout} onPress={() => { tap(); setCompact(value => !value); }}>
            <Ionicons name={compact ? 'grid-outline' : 'apps-outline'} size={21} color={c.text} />
          </Pressable>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel="Offline maps" style={s.layout}
          onPress={() => router.push('/offline-map')}>
          <Ionicons name="map-outline" size={22} color={c.accent} />
        </Pressable>
        <PressableScale accessibilityLabel="Save a video" onPress={() => { tap(); save(); }} style={s.add}>
          <GradientFill radius={19} />
          <Ionicons name="add" size={24} color={c.onAccent} />
        </PressableScale>
      </View>
      <View style={s.tabs}>
        {views.map(label => (
          <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: view === label }}
            style={[s.tab, view === label && { borderBottomColor: c.accent }]}
            onPress={() => { setView(label); setScrolled(false); top(); }}>
            {(width >= 440 || label !== 'Not analyzed' || !waiting) && <Ionicons name={VIEW_ICON[label]} size={16} color={view === label ? c.accent : c.sub} />}
            <Text numberOfLines={1} style={[s.tabText, view === label && { color: c.accent }]}>{label === 'Not analyzed' && width < 440 ? 'Pending' : label}</Text>
            {label === 'Not analyzed' && waiting > 0 && <Text style={[s.badge, view === label && { color: c.accent }]}>{waiting}</Text>}
          </Pressable>
        ))}
      </View>
  </>;
  const header = (
    <View style={s.header}>
      {brandBar}
      <>
        <View style={[s.search, focused && { borderColor: c.accent }]}>
          <Ionicons name="search-outline" size={20} color={focused ? c.accent : c.sub} />
          <TextInput style={s.input} accessibilityLabel="Search your library"
            placeholder={entriesView ? 'Search entries and notes' : width < 360 ? 'Search videos and details' : 'Search anything you remember'}
            placeholderTextColor={c.sub} value={q} onChangeText={setQ} onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)} onSubmitEditing={() => { if (!entriesView && !deepBusy) void load(); }}
            maxLength={1000} submitBehavior="submit" returnKeyType="search" />
          {!!q && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQ('')}>
            <Ionicons name="close-circle" size={20} color={c.sub} />
          </Pressable>}
        </View>
        {view === 'Videos' && !query && !focused && all && !error && items && <ContinueLast cards={items} />}
        {!!query && <>
          <View style={s.tools}>
            <Pressable accessibilityRole="button" disabled={deepBusy} style={s.tool} onPress={() => entriesView ? void library.deepSearch() : void load('deep')}>
              {deepBusy ? <ActivityIndicator size="small" color={c.accent} />
                : <Ionicons name="sparkles-outline" size={17} color={c.accent} />}
              <Text style={s.action}>{deepBusy ? 'Searching…' : 'Deep search'}</Text>
            </Pressable>
            {all && <Pressable accessibilityRole="button" style={s.tool} onPress={() => router.push({
              pathname: '/(tabs)/ask', params: { query, nonce: String(Date.now()) },
            })}>
              <Ionicons name="chatbubble-outline" size={16} color={c.accent} />
              <Text style={s.action}>Ask</Text>
            </Pressable>}
          </View>
          <Text accessibilityLiveRegion="polite" style={s.hint}>
            {deepBusy ? 'AI is looking for related terms…' : !extraTerms ? 'Deep search uses AI to expand your search.'
              : extraTerms.length ? 'Also searched for ' + extraTerms.join(', ') : 'No AI expansion. Showing local results.'}
          </Text>
        </>}
        {entriesView && <EntryFilters savedOnly={library.savedOnly} kind={library.kind} collection={folder}
          copy={library.copy} onSelect={(only, type) => { library.select(only, type); top(); }} />}
        <CollectionFilter cols={cols} saved={saved} filter={filter} onChange={selectFilter} guides={guides.length} />
        {!!library.error && <Text accessibilityRole="alert" style={[s.hint, { color: c.bad }]}>{library.error}</Text>}
        {!!library.notice && <Text accessibilityLiveRegion="polite" style={s.hint}>{library.notice}</Text>}
        {!!processing && <View style={s.progress}>
          <ActivityIndicator size="small" color={c.accent} />
          <Text style={s.progressText}>Organizing {processing === 1 ? 'a video' : processing + ' videos'}. You can leave this page.</Text>
        </View>}
        {!!rows.length && <View style={s.summary}>
          <Text numberOfLines={1} style={s.count}>{view === 'Entries'
            ? rows.length + (rows.length === 1 ? ' entry' : ' entries')
            : personal.length ? personal.length + ' saved · ' + (rows.length - personal.length) + ' video' + (rows.length - personal.length === 1 ? '' : 's')
            : (items?.length || 0) + (query ? ' matching' : ' saved') + (items?.length === 1 ? ' video' : ' videos')}</Text>
          <SortMenu entries={view === 'Entries'} order={order} searching={!!query}
            select={choice => { setOrders(prev => ({ ...prev, [view]: choice })); list.current?.scrollToOffset({ offset: 0 }); }} />
          <Pressable accessibilityRole="button" style={s.comparison}
            onPress={() => router.push({ pathname: '/(tabs)/ask', params: { mode: 'compare', nonce: String(Date.now()) } })}>
            <Ionicons name="git-compare-outline" color={c.accent} size={15} />
            <Text style={s.compareText}>Compare</Text>
          </Pressable>
        </View>}
      </>
      {error && <View style={s.error}>
        <Text accessibilityRole="alert" style={s.errorText}>Couldn’t load your library. Check your connection or server in Settings.</Text>
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => void load()}><Text style={s.action}>Retry</Text></Pressable>
      </View>}
    </View>
  );

  const empty = error ? undefined : !items || deepBusy ? (
    <View style={s.pair}>
      {Array.from({ length: columns }, (_, i) => <View key={i} style={{ width: tileW }}>
        <Skeleton style={{ height: tileW * COVER_RATIO, borderRadius: 16 }} />
        <Skeleton style={{ height: 14, marginTop: 10, width: '80%' }} />
        <Skeleton style={{ height: 12, marginTop: 6, width: '50%' }} />
      </View>)}
    </View>
  ) : folder && !query && !(entriesView ? group?.entries : group?.videos) ? (
    <EmptyState icon="folder-open-outline" title={entriesView ? 'No saved entries in this collection' : 'No videos in this collection'}
      text="Videos and individual entries are filed separately."
      action={<Button title={entriesView ? 'See videos' : 'See entries'} kind="secondary"
        onPress={() => setView(entriesView ? 'Videos' : 'Entries')} />} />
  ) : entriesView && library.savedOnly && !query && !library.kind && all && !saved.length ? (
    <EmptyState icon="bookmark-outline" title="Keep the parts you want to revisit"
      text="Save a highlight, frame or technique. Add your notes and file it in one or more collections."
      action={<Button title="Browse all entries" onPress={clear} />} />
  ) : query || !all || (entriesView && (library.savedOnly || library.kind)) ? (
    <EmptyState icon="search-outline" title={entriesView ? 'No matching entries' : 'No matching videos'}
      text="Try another keyword or widen your filters."
      action={<Button title="Clear search and filters" kind="secondary" onPress={clear} />} />
  ) : !items.length ? (
    <SampleMoment save={save} />
  ) : (
    <EmptyState icon="list-outline" title={processing ? 'Finding entries…' : 'No entries yet'}
      text="Places, products and ideas from your videos appear here."
      action={<Button title="See videos" kind="secondary" onPress={() => setView('Videos')} />} />
  );

  const refresh = <RefreshControl refreshing={refreshing} tintColor={c.sub} onRefresh={() => void load('refresh')} />;
  return (
    <SafeAreaView style={s.wrap} edges={['top']}>
      <View style={{ width: contentW, flex: 1, alignSelf: 'center' }}>
        {library.editing && library.editingSource && <SavedEntryEditor source={library.editingSource}
          card={library.editing.card} existing={library.editing.saved} onClose={() => library.edit(undefined)}
          onSaved={() => { library.edit(undefined); library.notify('Saved to Entries.'); }} />}
        {library.flow && <StudyFlow card={library.flow.card} start={library.flow.action} close={status => {
          library.start(undefined);
          if (status) library.notify(status === 'entry' ? 'Saved to Entries.' : 'Added to plan.');
        }} />}
        <Reveal fill change={view}>
        {view === 'Not analyzed' ? <NotAnalyzed top={brandBar} tileW={tileW} columns={columns} onQueued={() => { countWaiting(); void load(); }} /> :
          <FlatList ref={list} data={rows}
            initialNumToRender={5} windowSize={7} maxToRenderPerBatch={5}
            onScroll={event => {
              const away = event.nativeEvent.contentOffset.y > 560;
              if (away !== scrolled) setScrolled(away);
            }} scrollEventThrottle={120} keyboardShouldPersistTaps="handled" ListHeaderComponent={header}
            contentContainerStyle={{ paddingBottom: 32 }} refreshControl={refresh}
            ItemSeparatorComponent={() => <View style={{ height: 16 }} />} ListEmptyComponent={empty}
            renderItem={({ item }) => {
              if (item.kind === 'entry') return <UnifiedEntry row={item.item} onEdit={() => library.edit(item.item)}
                onOpen={() => void library.open(item.item)} onPlan={() => void library.open(item.item, true)} />;
              if (item.kind === 'result') return <SearchResult card={item.card} />;
              return <View style={s.pair}>{item.cards.map(card => (
                <ItemCard key={card.id} card={card} width={tileW} compact={compact} onPress={() => router.push({
                  pathname: '/item/[id]', params: { id: String(card.id) },
                })} />
              ))}</View>;
            }} />}
        </Reveal>
        {scrolled && view !== 'Not analyzed' && <Pressable accessibilityRole="button" accessibilityLabel="Back to top"
          onPress={() => list.current?.scrollToOffset({ offset: 0, animated: false })} style={s.top}>
          <Ionicons name="arrow-up" size={21} color={c.text} />
        </Pressable>}
      </View>
    </SafeAreaView>
  );
}

const styles = (c: Palette) => ({
  wrap: { flex: 1, backgroundColor: c.bg },
  header: { paddingBottom: 7 },
  masthead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 7, paddingHorizontal: PAD, paddingTop: 14 },
  logo: { justifyContent: 'center' as const },
  brand: { flex: 1, ...font.largeTitle, fontSize: 29, fontWeight: '800' as const, color: c.text },
  layout: { width: 38, height: 38, alignItems: 'center' as const, justifyContent: 'center' as const },
  top: { position: 'absolute' as const, bottom: 16, right: 16, width: 44, height: 44, borderRadius: 22,
    backgroundColor: c.raised, borderWidth: 1, borderColor: c.line, justifyContent: 'center' as const, alignItems: 'center' as const },
  add: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.accent, alignItems: 'center' as const, justifyContent: 'center' as const },
  tabs: { marginHorizontal: PAD, marginTop: 8, flexDirection: 'row' as const, gap: 4, borderBottomWidth: 1, borderColor: c.line },
  tab: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const,
    gap: 6, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabText: { ...font.callout, fontWeight: '700' as const, color: c.sub, flexShrink: 1 },
  badge: { ...font.caption, fontWeight: '700' as const, color: c.sub, fontVariant: ['tabular-nums' as const] },
  search: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginHorizontal: PAD, marginTop: 14,
    backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 14, paddingHorizontal: 12 },
  input: { flex: 1, minWidth: 0, ...font.callout, color: c.text, height: 46, outlineStyle: "none" as any },
  tools: { flexDirection: 'row' as const, paddingHorizontal: PAD, justifyContent: 'space-between' as const, flexWrap: 'wrap' as const },
  tool: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 42 },
  action: { ...font.callout, fontWeight: '600' as const, color: c.accent },
  hint: { ...font.sub, color: c.sub, paddingHorizontal: PAD, marginBottom: 3 },
  progress: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginHorizontal: PAD, marginTop: 10 },
  progressText: { ...font.sub, color: c.sub, flex: 1 },
  summary: { marginHorizontal: PAD, gap: 14, flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 35 },
  count: { ...font.sub, flex: 1, color: c.sub, fontWeight: '600' as const },
  comparison: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, minHeight: 36 },
  compareText: { ...font.sub, fontWeight: '600' as const, color: c.accent },
  error: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginHorizontal: PAD, marginTop: 12,
    backgroundColor: c.badSoft, padding: 12, borderRadius: 14 },
  errorText: { ...font.sub, color: c.bad, flex: 1 },
  pair: { flexDirection: 'row' as const, gap: GAP, paddingHorizontal: PAD },
});
