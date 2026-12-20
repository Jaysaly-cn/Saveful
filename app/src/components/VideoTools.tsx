import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, Card } from '../lib/api';
import type { Purpose } from '../lib/intent';
import type { StudyPick } from '../lib/study';
import { purposes, PurposeMenu, PurposeResult, selectedSetting } from './PurposeResult';
import { usePurpose } from './usePurpose';
import { Action, StudyFlow, ToolKind } from './StudyFlow';
import { useGuideProgress } from '../lib/guideProgress';
import { guideItem, PlanItem, proofItem } from '../lib/plans';
import { font, useTheme } from '../lib/theme';
import { entryItem, planKey, studyItem } from '../lib/planSources';
import { useSavedEntries } from '../lib/savedStorage';
import { filterMoments, videoMoments, VideoMoment } from '../lib/videoMoments';
import { askAbout } from './EntryList';
import { TravelBook } from './TravelBook';
import { RecipeBook } from './RecipeBook';
import { useKitchen } from './useKitchen';
import { GuideView } from './GuideView';
import { MomentPicker } from './PlanPicker';
import { Preview } from './VideoFrames';
import { Button, Pill, Skeleton } from './ui';

function GuideButton({ card, open }: { card: Card; open: () => void }) {
  const { ready, completed, total, stale, current } = useGuideProgress(card);
  const title = stale ? 'Review updated guide' : !ready ? 'Open guide'
    : completed === total ? 'Review completed guide'
    : completed || current ? `Resume guide · Step ${current + 1} of ${total}` : `Follow along · ${total} steps`;
  return <Button title={title} icon="list-circle-outline" onPress={open} />;
}

function MomentSheet({ rows, card, close, onAdd, onSave }: {
  onSave: (item: PlanItem) => void;
  rows: VideoMoment[]; card: Card; close: () => void; onAdd: (item: PlanItem) => void;
}) {
  const { c } = useTheme();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const { entries } = useSavedEntries();
  const bookmarks = useMemo(() => new Set(entries?.map(e => planKey(e.source))), [entries]);
  const results = useMemo(() => filterMoments(rows, query), [rows, query]);
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: 640, paddingHorizontal: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 12 }}>
            <Text style={{ ...font.title, flex: 1, color: c.text }}>Moments</Text>
            <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
              <Text style={{ ...font.headline, color: c.accent }}>Done</Text>
            </Pressable>
          </View>
          <Text numberOfLines={2} style={{ ...font.callout, color: c.sub }}>{card.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card,
            marginTop: 14, paddingHorizontal: 14, borderRadius: 14, gap: 8,
            borderWidth: 1, borderColor: focused ? c.accent : c.line }}>
            <Ionicons name="search-outline" color={c.sub} size={20} />
            <TextInput accessibilityLabel="Search moments" placeholder="Search by word or time" value={query}
              placeholderTextColor={c.faint} autoCorrect={false} onChangeText={setQuery}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              style={{ ...font.body, color: c.text, flex: 1, minWidth: 0, height: 48, outlineWidth: 0 }} />
            {!!query && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10}
              onPress={() => setQuery('')}><Ionicons name="close-circle" size={20} color={c.sub} /></Pressable>}
          </View>
          <Text style={{ ...font.sub, color: c.sub, marginVertical: 14 }}>
            {results.length} {results.length === 1 ? 'result' : 'results'} · Bookmark to save · + for a plan
          </Text>
          <FlatList data={results} keyExtractor={row => row.proof} keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={{ ...font.body, color: c.text }}>Try another word or timestamp.</Text>}
            renderItem={({ item: row }) => {
              const item = proofItem(card, row.proof);
              const bookmarked = item && bookmarks.has(planKey(item));
              const kind = row.frame ? 'Frame' : 'Key point';
              return (
                <View style={{ backgroundColor: c.card, marginBottom: 10, padding: 14, borderRadius: 16, flexDirection: 'row', gap: 10 }}>
                  <Pressable accessibilityRole="button" style={{ flex: 1, gap: 8 }} onPress={() => {
                    close();
                    router.push({ pathname: '/item/[id]', params: {
                      id: String(card.id), moment: row.time, proof: row.proof, version: card.source_version,
                    } });
                  }}>
                    <Text style={{ ...font.sub, color: c.sub, fontWeight: '600' }}>
                      <Text style={{ color: c.accent, fontVariant: ['tabular-nums'] }}>{row.time}</Text>   {kind}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      {row.frame && <Preview path={row.frame.url} size={64} />}
                      <Text style={{ ...font.callout, flex: 1, color: c.text }}>{row.text}</Text>
                    </View>
                  </Pressable>
                  {item && <View style={{ gap: 4 }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={bookmarked ? `Saved ${kind.toLowerCase()} at ${row.time}` : `Save ${kind.toLowerCase()} at ${row.time} as entry`}
                    onPress={() => onSave(item)} style={{ alignItems: 'center', justifyContent: 'center', width: 44, height: 44 }}>
                    <Ionicons name={bookmarked ? 'bookmark' : 'bookmark-outline'} size={20} color={c.accent} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Add ${kind.toLowerCase()} at ${row.time} to plan`}
                    style={{ borderRadius: 22, backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center', width: 44, height: 44 }}
                    onPress={() => onAdd(item)}><Ionicons name="add" size={23} color={c.accent} /></Pressable></View>}
                </View>
              );
            }} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function isStudy(id: Purpose): id is ToolKind {
  return id === 'frames' || id === 'settings' || id === 'objects';
}

export function VideoTools({ card, startGuide, proof, openOriginal, refresh, visit, exact, entryId }: {
  visit?: string; exact: boolean; entryId?: string;
  card: Card; startGuide: boolean; proof?: string; openOriginal: () => void; refresh: (card: Card) => void;
}) {
  const { c } = useTheme();
  const rows = useMemo(() => videoMoments(card), [card]);
  const [panel, setPanel] = useState<'guide' | 'moments' | null>(startGuide ? 'guide' : null);
  const [study, setStudy] = useState<Action>();
  const [inEntries, setInEntries] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<ToolKind, StudyPick>>>({});
  const progress = useGuideProgress(card);
  const kitchen = useKitchen(card, progress);
  const resume = progress.ready && !progress.stale && progress.completed < progress.total &&
    (progress.current > 0 || progress.completed > 0);
  const state = usePurpose(card, visit, resume, exact);
  const { primary, options, secondary, choice, proof: focus, unmet } = state.result;
  const tools = options.filter(isStudy);
  const [selected, setSelected] = useState<PlanItem | null>(null);
  const [saved, setSaved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const openGuide = async () => {
    if (checking) return;
    setChecking(true);
    setError('');
    try {
      const latest = await api.get(card.id);
      if (!latest.guide || latest.guide.version !== card.guide?.version || latest.source_version !== card.source_version) {
        refresh(latest);
        setError('The video changed. Review the updated details before starting.');
      } else setPanel('guide');
    } catch {
      setError('Could not check the latest steps. Please try again.');
    } finally { setChecking(false); }
  };
  const pick = (item: PlanItem) => { setSaved(false); setPanel(null); setSelected(item); };
  const guide = card.guide && card.source_version;
  const pointed = !exact && primary === 'moments' && !choice && !unmet ? focus : undefined;
  const entry = card.entries?.find(e => e.id === (exact ? entryId : pointed?.startsWith('entry:') ? pointed.slice(6) : undefined));
  const selectedProof = exact ? proof : pointed;
  const current = entry && !proof && (!exact || entry.t) ? entryItem(card, entry) :
    selectedProof ? proofItem(card, selectedProof) : null;
  const setting = !exact && primary === 'settings' && !unmet ? selectedSetting(card, focus, drafts.settings) : undefined;
  const openStudy = (tool: ToolKind) => {
    if (tool !== primary) state.choose(tool);
    const initial = tool === 'settings' && !drafts.settings ? setting?.pick : undefined;
    setStudy({ tool, initial });
  };
  const run = (id: Purpose) => {
    state.lock();
    if (isStudy(id)) openStudy(id);
    else if (id === 'guide') void openGuide();
    else if (id === 'moments') setPanel('moments');
    else if (id === 'compare') askAbout(card, undefined, 'compare');
    else if (id === 'frame') state.choose('frame');
    else openOriginal();
  };
  const saveSource = (item: PlanItem) => { setPanel(null); setStudy({ target: 'entry', item }); };
  const direct = current || (setting && !choice ? studyItem(card, setting.pick) : undefined);
  const activate = (id: Purpose) => <Button key={id} title={setting && setting.total === 1 ? 'View source' : purposes[id].name}
    icon={purposes[id].icon} onPress={() => run(id)} />;
  const recipes = !!card.recipes?.length && !!card.recipe_version;
  const showDefault = !exact && !state.manual && !state.pinned && !state.text && !state.preset && !choice;
  const recipeFirst = recipes && showDefault;
  const trip = card.travel && <TravelBook card={card} onAdd={stop => pick(entryItem(card, stop))} />;
  const tripFirst = !!trip && showDefault;
  const secondaryVisible = !exact && secondary && !choice;
  if (state.loading && visit) return <Skeleton style={{ height: 150, borderRadius: 16, marginTop: 12 }} />;
  return (
    <View style={{ marginTop: 8, gap: 4 }} onTouchStart={state.lock}>
      {!exact && <PurposeMenu state={state} />}
      {recipeFirst && primary === 'guide' && <GuideButton card={card} open={openGuide} />}
      {recipeFirst && <RecipeBook card={card} kitchen={kitchen} />}
      {tripFirst && trip}
      {!tripFirst && !recipeFirst && !exact && !choice && !unmet && !current && <PurposeResult card={card} kind={primary} proof={focus}
        draft={isStudy(primary) ? drafts[primary] : undefined} activate={() => run(primary)} />}
      {!exact && current && (
        <View style={{ padding: 16, gap: 9, backgroundColor: c.card, borderRadius: 16 }}>
          <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>
            {current.time || 'Text only'}{current.time && '  ·  ' + (entry ? 'Highlight' : 'Key point')}
          </Text>
          <Text selectable style={{ ...font.headline, color: c.text }}>{current.name}</Text>
          {!!entry?.description && <Text selectable style={{ ...font.callout, color: c.text }}>{entry.description}</Text>}
        </View>
      )}
      {!exact && choice && secondary && <>
        <Text style={{ ...font.callout, color: c.sub }}>Which would you like to see first?</Text>
        {[primary, secondary].map(id => <Button key={id} title={purposes[id].name} icon={purposes[id].icon}
          kind="secondary" onPress={() => { state.lock(); state.choose(id); }} />)}
      </>}
      {!exact && !choice && !current && !(tripFirst && primary === 'moments') && !(recipeFirst && primary === 'guide') && (primary === 'guide'
        ? <GuideButton card={card} open={openGuide} />
        : primary !== 'frame' && options.includes(primary) && activate(primary))}
      {direct && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 130 }}><Button title="Save entry" kind={setting ? 'secondary' : 'primary'}
          icon="bookmark-outline" onPress={() => saveSource(direct)} /></View>
        <View style={{ flex: 1, minWidth: 130 }}><Button title={exact && proof ? 'Add moment to plan' : 'Add to plan'}
          kind="secondary" icon="add" onPress={() => pick(direct)} /></View>
      </View>}
      {checking && <ActivityIndicator color={c.accent} />}
      {!!error && <Text style={{ ...font.sub, color: c.bad }}>{error}</Text>}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {secondaryVisible && <Pill text={purposes[secondary].name} icon={purposes[secondary].icon} onPress={() => run(secondary)} />}
        {!!rows.length && (exact || tripFirst || primary !== 'moments' || !!current) && secondary !== 'moments' &&
          <Pill text="Moments" icon="time-outline" onPress={() => run('moments')} />}
        <Pill text="Ask" icon="chatbubble-outline" onPress={() => askAbout(card, entry)} />
        {(exact || (!state.text && primary !== 'compare' && secondary !== 'compare')) &&
          <Pill text="Compare" icon="git-compare-outline" onPress={() => run('compare')} />}
      </View>
      {!tripFirst && trip}
      {recipes && !recipeFirst && <RecipeBook card={card} kitchen={kitchen} entryId={entryId} />}
      {study && <StudyFlow card={card} start={study} tools={tools} drafts={drafts}
        onDraft={(kind, draft) => setDrafts(prev => ({ ...prev, [kind]: draft }))}
        onSwitch={kind => { state.choose(kind); setStudy({ tool: kind }); }} close={status => {
        setStudy(undefined);
        if (status) { setInEntries(status === 'entry'); setSaved(status === 'plan'); }
      }} />}
      {inEntries && <Button title="View saved entries" kind="secondary" icon="checkmark-circle-outline"
        onPress={() => router.navigate({ pathname: '/', params: { view: 'saved', nonce: String(Date.now()) } })} />}
      {panel === 'guide' && guide && <GuideView kitchen={recipes ? kitchen : undefined} card={card} onClose={() => setPanel(null)}
        onAddToPlan={() => pick(guideItem(card))} />}
      {panel === 'moments' && <MomentSheet rows={rows} card={card} close={() => setPanel(null)} onAdd={pick} onSave={saveSource} />}
      {selected && <MomentPicker card={card} item={selected} onClose={() => setSelected(null)} onSaved={() => setSaved(true)} />}
      {saved && <Pressable accessibilityRole="button" onPress={() => {
        setSaved(false);
        router.push({ pathname: '/(tabs)/ask', params: { mode: 'plan', nonce: String(Date.now()) } });
      }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, backgroundColor: c.card, borderRadius: 14 }}>
        <Ionicons name="checkmark-circle" color={c.good} size={20} />
        <Text accessibilityLiveRegion="polite" style={{ ...font.callout, flex: 1, color: c.text }}>Added to plan</Text>
        <Text style={{ ...font.callout, fontWeight: '600', color: c.accent }}>View plans</Text>
      </Pressable>}
    </View>
  );
}
