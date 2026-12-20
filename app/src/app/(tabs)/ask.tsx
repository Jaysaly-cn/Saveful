// A conversation belongs to a single selection. Switching targets clears its display and request history.
import { Reveal } from '../../components/Motion';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View }
  from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AskComposer, Photos, releaseUri } from '../../components/AskComposer';
import { emptyDraft, MediaDraft, parseDraft, prepareVideo } from '../../lib/askMedia';
import { ScopePanel, ScopePicker, Selection } from '../../components/AskScope';
import { PlanPicker } from '../../components/PlanPicker';
import { IconName, Pill, PressableScale, Skeleton, tap } from '../../components/ui';
import { api, Card, isProcessing, mediaUrl, TYPE_ICON } from '../../lib/api';
import { groupReviews } from '../../lib/reviews';
import { anchorSelection } from '../../lib/comparison';
import { ChatHistory } from '../../components/ChatHistory';
import { PlansView } from '../../components/PlansView';
import { ComparePicker } from '../../components/ComparePicker';
import { Conversation, rememberChat, Turn } from '../../lib/chatHistory';
import { takeSuggestion } from '../../lib/suggestionRoute';
import { learnPreference } from '../../lib/personalMemory';
import { topicsFor } from '../../lib/suggestions';
import { planScope } from '../../lib/plans';
import { AnswerSource } from '../../components/AnswerSource';
import { font, Palette, shadow, useStyles, useTheme } from '../../lib/theme';

function Exchange({ turn, latest, cards, recover, onAnswer }: {
  turn: Turn; latest: boolean; cards: Card[]; recover?: () => void; onAnswer: (top: number) => void;
}) {
  const { c } = useTheme();
  const s = useStyles(styles);
  const { reply } = turn;
  const top = useRef(0);
  return (
    <View style={{ marginTop: 20 }} onLayout={e => { top.current = e.nativeEvent.layout.y; }}>
      {turn.expiredPhotos && <Text style={[s.hint, { marginHorizontal: 18, textAlign: 'right' }]}>Temporary photos expired · attach again if needed</Text>}
      {!!turn.photos.length && <View style={{ alignSelf: 'flex-end', marginRight: 16, marginBottom: 6 }}>
        <Photos photos={turn.photos} />
      </View>}
      {!!turn.videoTitle && <Text numberOfLines={1} style={{ ...font.sub, marginHorizontal: 18, color: c.sub,
        marginBottom: 6, textAlign: 'right' }}>{turn.videoTitle}</Text>}
      <Text selectable style={s.question}>{turn.question}</Text>
      <View style={s.answer} onLayout={e => {
        const y = e.nativeEvent.layout.y;
        if (latest) requestAnimationFrame(() => onAnswer(top.current + y));
      }}>
        <View style={s.answerHead}>
          <Ionicons name={reply.found ? 'sparkles' : 'help-circle'} size={17} color={reply.found ? c.accent : c.warn} />
          <Text style={[s.answerLabel, !reply.found && { color: c.warn }]}>
            {!reply.found ? 'Couldn’t verify this' : reply.evidence === 'photos' ? 'From your photos'
              : reply.evidence === 'mixed' ? 'Photos and saves' : 'From your saves'}
          </Text>
        </View>
        <Text selectable style={s.answerText}>{reply.answer}</Text>
        {reply.found && !!reply.citations.length && <AnswerSource citations={reply.citations} photos={turn.photos} cards={cards} />}
        {!reply.found && latest && <View style={{ marginTop: 10, alignItems: 'flex-start', gap: 8 }}>
          <Text style={s.hint}>{turn.photosOnly ? 'Only your attached photos were checked.' : turn.scoped
            ? 'No supporting detail in this selection.' : 'No matching evidence. Try another detail or a photo.'}</Text>
          {!!recover && <Pill text="Edit question" icon="create-outline" onPress={recover} />}
        </View>}
        {turn.expiredPhotos && <Text style={[s.hint, { marginHorizontal: 18, textAlign: 'right' }]}>Temporary photos expired · attach again if needed</Text>}
      {!!turn.photos.length && reply.evidence === 'photos' && reply.found && /\d/.test(reply.answer) && (
          <Text style={s.hint}>Check small text and numbers in the original photo.</Text>
        )}
      </View>
      {latest && reply.searched > 0 && <Text style={s.searched}>Checked {reply.searched} saved video{reply.searched === 1 ? '' : 's'}</Text>}
    </View>
  );
}

type Suggestion = { text: string; preview?: string; card?: Card };

function promptsFor(scope: Selection[], cards: Card[]): Suggestion[] {
  if (scope.length >= 2) {
    if (groupReviews(scope).length < scope.length) return [
      { text: 'What do the sources agree on? Attribute differences to each video.' },
      { text: scope.every(x => x.entry?.kind === 'product') ? 'Which differences depend on the version or test conditions?'
        : 'Compare the perspectives and examples in these videos. Which points appear in only one?' },
    ];
    const price = scope.every(x => x.entry?.fields.price);
    return [{ text: price ? 'Compare the prices and explain the differences.' : 'What differences can I verify across these sources?' },
      { text: 'What details are missing from each?' }];
  }
  if (scope.length) {
    const { card, entry } = scope[0];
    if (!entry) return [{ text: 'What are the highlights of this video?' },
      ...(card.instruction ? [{ text: 'What did I save this for?' }] : [])];
    const field = Object.keys(entry.fields).find(k => k !== 'original_name' && k !== 'visual');
    return [{ text: 'What does the video say about ' + entry.name.slice(0, 110) + '?' },
      ...(field ? [{ text: 'What does it say about ' + field.replace(/_/g, ' ') + '?' }] : [])];
  }
  const prompts: Suggestion[] = [];
  const seen = new Set<string>();
  for (const card of cards) {
    const entry = card.entries?.find(e => !seen.has(e.kind));
    if (!entry) continue;
    const subject = entry.name.slice(0, 86);
    const text = entry.kind === 'moment' ? 'What happens during ' + subject + '?'
      : entry.kind === 'place' ? 'What can I see at ' + subject + '?'
      : entry.kind === 'workout' ? 'How is ' + subject + ' demonstrated?'
      : 'What does the video show about ' + subject + '?';
    if (prompts.some(p => p.text === text)) continue;
    prompts.push({ text, card, preview: entry.frame_url || card.frames[0]?.url || card.video.thumbnail_url || undefined });
    seen.add(entry.kind);
    if (prompts.length === 3) break;
  }
  if (!prompts.length && cards.length) prompts.push({ text: 'What were the highlights of ' + cards[0].title + '?' });
  return prompts;
}

export default function Ask() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const { itemId, entryId, mode, nonce, query, resumePlan } = useLocalSearchParams<{
    itemId?: string; entryId?: string; mode?: string; nonce?: string; query?: string; resumePlan?: string;
  }>();
  const [cards, setCards] = useState<Card[]>([]);
  const [unavailable, setUnavailable] = useState<Card[]>([]);
  const [needsSource, setNeedsSource] = useState(false);
  const [scope, setScope] = useState<Selection[]>([]);
  const [suggested, setSuggested] = useState<Card[]>();
  const [suggestionError, setSuggestionError] = useState(false);
  const [picker, setPicker] = useState<'choose' | 'compare' | null>(null);
  const [workspace, setWorkspace] = useState<'Ask' | 'Plan'>('Ask');
  const [showHistory, setShowHistory] = useState(false);
  const thread = useRef('');
  const [plan, setPlan] = useState<Selection>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<MediaDraft>(emptyDraft);
  const [progress, setProgress] = useState('');
  const sending = useRef(false);
  const [pending, setPending] = useState('');
  const [err, setErr] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollNext = useRef(false);
  const answerIndex = useRef(-1);
  const request = useRef(0);
  const [composerId, setComposerId] = useState(0);
  const [activeScope, setActiveScope] = useState('');
  const libraryKey = useRef('');
  const selection = useRef<Selection[]>([]);
  const consumed = useRef('');
  // A video's recap opens Ask with that video and one of its suggested questions: ask it right away.
  const autoAsk = useRef('');
  const grouped = useMemo(() => groupReviews(scope), [scope]);
  const prompts = useMemo(() => promptsFor(scope, cards), [scope, cards]);
  const canCompare = cards.length > 1 || cards.some(card => (card.entries?.length ?? 0) > 1);
  const liveUris = useRef(new Set<string>());
  useEffect(() => {
    const uris = new Set([...draft.photos, ...(draft.video ? [draft.video] : []), ...(draft.audio ? [draft.audio] : []), ...turns.flatMap(t => t.photos)]
      .map(f => f.uri).filter(u => u.startsWith('blob:')));
    liveUris.current.forEach(uri => { if (!uris.has(uri)) releaseUri(uri); });
    liveUris.current = uris;
  }, [draft, turns]);
  useEffect(() => () => {
    request.current++;
    liveUris.current.forEach(releaseUri);
  }, []);
  const changeScope = useCallback((next: Selection[]) => {
    request.current++;
    scrollNext.current = false; answerIndex.current = -1;
    scroller.current?.scrollTo({ y: 0, animated: false });
    thread.current = '';
    selection.current = next;
    setComposerId(n => n + 1);
    setDraft(emptyDraft); sending.current = false; setProgress('');
    setNeedsSource(false); setScope(next); setTurns([]); setPending(''); setQ(''); setPicker(null);
    setErr(''); setPlan(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    const key = JSON.stringify([itemId, entryId, mode, nonce, query]);
    const incoming = (itemId || query || mode === 'compare' || mode === 'plan') && consumed.current !== key;
    setSuggested(undefined);
    setSuggestionError(false);
    if (incoming) setPicker(null);
    if (incoming) {
      setWorkspace(mode === 'plan' ? 'Plan' : 'Ask');
      if (itemId || query) changeScope([]);
    }
    setLoading(true);
    setLoadError('');
    planScope().then(async server => {
      if (!active) return;
      // Clear attachments before fetching from a new library, even if the fetch fails.
      if (libraryKey.current && libraryKey.current !== server) {
        setShowHistory(false); changeScope([]); setCards([]); setUnavailable([]);
      }
      libraryKey.current = server; setActiveScope(server);
      const list = await api.list();
      if (server !== await planScope() || !active) return;
      const ready = list.filter(x => !x.title_only && (x.status === 'done' || x.status === 'partial'));
      setCards(ready);
      setUnavailable(list.filter(x => x.title_only || isProcessing(x.status) || x.status === 'failed'));
      const lost = selection.current.some(({ card, entry }) => !ready.some(x => x.id === card.id
        && x.created_at === card.created_at && x.source_version === card.source_version && (!entry || x.entries?.some(e => e.id === entry.id))));
      if (lost) {
        request.current++; sending.current = false; setPending(''); setProgress('');
        selection.current = []; setScope([]); setTurns([]); setNeedsSource(true);
        setErr('That selection changed. Choose a source to continue.');
      }
      if (incoming) {
        consumed.current = key;
        if (!itemId && typeof nonce === 'string' && nonce.startsWith('idea-') && (mode === 'plan' || mode === 'compare')) {
          const fresh = takeSuggestion(nonce, server, mode, ready);
          if (!fresh) { setSuggestionError(true); return; }
          setSuggested(fresh);
          if (mode === 'compare') setPicker('compare');
          return;
        }
        if (!itemId && mode === 'plan') return;
        if (!itemId && mode === 'compare') { setPicker('compare'); return; }
        if (!itemId && query) {
          setQ(query.slice(0, 1000));
          return;
        }
        const card = ready.find(x => x.id === Number(itemId));
        const entry = card?.entries?.find(x => x.id === entryId);
        if (!card || (entryId && !entry)) {
          setNeedsSource(true);
          setErr('This selection is no longer available. Choose another source.');
          return;
        }
        changeScope([{ card, entry }]);
        if (mode === 'compare') setPicker('compare');
        else if (query) { setQ(query.slice(0, 1000)); autoAsk.current = query.slice(0, 1000); }
      }
    }).catch(e => { if (active) setLoadError(retry ? "Still unable to connect. Check the server in Settings." : e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [changeScope, entryId, itemId, mode, nonce, query, retry]));

  const browsing = !loading && !loadError;
  const ready = browsing && cards.length > 0;
  const updateDraft = useCallback((next: MediaDraft) => { setDraft(next); setErr(''); }, []);
  const editText = (text: string) => {
    const oldLink = parseDraft(q, draft, ready).inline?.url;
    if (draft.imported && oldLink && !text.includes(oldLink)) {
      setDraft({ ...draft, imported: undefined });
    }
    setErr(''); setQ(text);
  };

  const ask = async (question = q) => {
    const parsed = parseDraft(question, draft, ready);
    if ((needsSource && !parsed.photosOnly && !parsed.video) || !parsed.ready || draft.audio || pending || !browsing || sending.current) return;
    if (parsed.text.length > 1000) { setErr('Keep your question under 1,000 characters.'); return; }
    const id = ++request.current;
    const current = () => request.current === id;
    const sameLibrary = async () => {
      const key = await planScope();
      if (!current()) return false;
      if (key !== libraryKey.current) {
        changeScope([]); setRetry(n => n + 1); return false;
      }
      return true;
    };
    const text = parsed.text;
    sending.current = true;
    tap(); Keyboard.dismiss();
    scrollNext.current = true;
    setPending(text); setErr(''); setProgress('Preparing your question…');
    let targets = scope;
    let videoTitle: string | undefined;
    // Keep requests for a new video independent from the previous chat.
    const history = parsed.video ? [] : turns.filter(t => t.reply.found && !!t.photosOnly === parsed.photosOnly)
      .slice(-3).map(t => ({ question: t.question, answer: t.reply.answer.slice(0, 2000) }));
    try {
      if (!await sameLibrary()) return;
      if (parsed.video) {
        const card = await prepareVideo(draft, parsed.url?.url, cards, current, (label, saved) => {
          if (!current()) return;
          setProgress(label);
          if (saved) setDraft(previous => ({ ...previous, imported: saved }));
        }, sameLibrary);
        if (!card || !await sameLibrary()) return;
        setNeedsSource(false);
        videoTitle = (card.receipt === 'reused' ? 'Already saved' : card.receipt === 'resumed' ? 'Retried' : 'Saved') + ' · ' + card.title;
        targets = [{ card }];
        setCards(prev => [card, ...prev.filter(x => x.id !== card.id)]);
        thread.current = ''; selection.current = targets;
        setScope(targets); setTurns([]);
        // If answering fails, retry against the saved source without enqueueing it again.
        setDraft({ ...emptyDraft, photos: draft.photos });
        setQ(text);
      }
      setProgress(parsed.photo ? 'Checking your photos…' : targets.length ? 'Reading your selection…' : 'Looking through your saves…');
      const reviews = groupReviews(targets).length < targets.length;
      const sources = targets.map(x => ({ reviews, compare: targets.length > 1, item_id: x.card.id, entry_id: x.entry?.id, source_version: x.card.source_version }));
      const reply = parsed.photo
        ? await api.askImages(text, sources, history, draft.photos, parsed.photosOnly)
        : await api.ask(text, sources, history);
      if (!await sameLibrary()) return;
      scrollNext.current = false;
      answerIndex.current = parsed.video ? 0 : turns.length;
      const next = [...(parsed.video ? [] : turns), { question: text, reply, photos: draft.photos,
        photosOnly: parsed.photosOnly, videoTitle, scoped: !!targets.length }];
      setTurns(next);
      if (!thread.current) thread.current = Date.now() + '-' + Math.random().toString(36).slice(2);
      void rememberChat(libraryKey.current, thread.current, targets, next).catch(() => {
        if (current()) setErr('Your answer is here, but this chat could not be saved on this device.');
      });
      setQ('');
    } catch (error) {
      if (current()) {
        setErr(error instanceof Error ? error.message : 'Could not load an answer. Try again.');
        scrollNext.current = true;
      }
    } finally {
      if (current()) { sending.current = false; setPending(''); setProgress(''); }
    }
  };
  useEffect(() => {
    if (!autoAsk.current || !scope.length || !ready) return;
    const text = autoAsk.current;
    autoAsk.current = '';
    void ask(text);
  }, [scope, ready]);  // eslint-disable-line react-hooks/exhaustive-deps
  function stopWaiting() {
    request.current++;
    sending.current = false;
    setPending(''); setProgress('');
    if (draft.imported || parsedDraft.video) setErr('Stopped waiting. Saving may continue in Library. Check there before sending again.');
  }
  const parsedDraft = parseDraft(q, draft, ready);
  const newVideo = parsedDraft.video || draft.link !== undefined;
  const hasAttachment = !!(draft.photos.length || draft.audio || newVideo);
  function chooseSource(next: Selection[]) {
    changeScope(next);
    // Preserve unsent work when narrowing the scope. Never carry an earlier answer into a different chat.
    if (!newVideo) {
      setDraft({ ...draft, photosOnly: false });
      setQ(q);
    }
  }
  function openChat(chat: Conversation) {
    const targets = chat.targets.flatMap(target => {
      const card = cards.find(x => x.id === target.id && x.created_at === target.created && x.source_version === target.version);
      const entry = card?.entries?.find(x => x.id === target.entry);
      return card && (!target.entry || entry) ? [{ card, entry }] : [];
    });
    const restored = targets.length > 1 ? targets.map(anchorSelection) : targets;
    const distinct = new Set(restored.map(x => x.card.id + '/' + x.entry?.id));
    const lost = targets.length !== chat.targets.length || distinct.size !== restored.length;
    changeScope(lost ? [] : restored);
    thread.current = chat.id;
    setTurns(chat.turns); setShowHistory(false);
    if (lost) { setNeedsSource(true); setErr('An original source changed. Choose a new scope before asking again.'); }
    else if (chat.turns[chat.turns.length - 1]?.photosOnly) {
      setNeedsSource(true);
      setDraft({ ...emptyDraft, photosOnly: true });
      setErr('These photos expired. Attach them again or choose a source.');
    }
    scrollNext.current = true;
  }
  const showPairShortcut = ready && canCompare && !scope.length && !turns.length && !pending && !hasAttachment && !q.trim();
  const waiting = unavailable.find(x => isProcessing(x.status));
  const blocked = waiting || unavailable.find(x => x.title_only) || unavailable[0];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
        gap: 14, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 10 }}>
        <View style={{ flexDirection: 'row', backgroundColor: c.fill, padding: 3, borderRadius: 14 }}>
          {(['Ask', 'Plan'] as const).map(tab => <Pressable key={tab} accessibilityRole="tab"
            accessibilityState={{ selected: tab === workspace }} onPress={() => { Keyboard.dismiss(); setWorkspace(tab); }}
            style={{ paddingHorizontal: 18, paddingVertical: 9, borderRadius: 11, backgroundColor: tab === workspace ? c.card : 'transparent' }}>
            <Text style={{ ...font.headline, color: tab === workspace ? c.accent : c.sub }}>{tab}</Text>
          </Pressable>)}
        </View>
        <View style={{ flex: 1 }} />
        {workspace === 'Ask' && <Pressable accessibilityLabel="History" accessibilityRole="button" disabled={!browsing || !!pending}
          onPress={() => setShowHistory(true)} style={{ flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44 }}>
          <Ionicons name="time-outline" size={19} color={c.accent} />
          <Text style={{ ...font.sub, color: c.accent }}>History</Text>
        </Pressable>}
      </View>
      {suggestionError && <Text accessibilityRole="alert" style={{ ...font.sub, color: c.bad, marginHorizontal: 18 }}>
        This suggestion expired or a save changed. Return to Library for a fresh suggestion.
      </Text>}
      <Reveal fill change={workspace}>
      {workspace === 'Plan' ? <ScrollView key={nonce} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        {loading ? <Skeleton style={{ margin: 16, height: 64 }} /> : <>
          {!!loadError && <Pill text="Retry loading sources" onPress={() => setRetry(n => n + 1)} />}
          <PlansView initial={mode === 'plan' ? suggested : undefined} clearInitial={() => setSuggested(undefined)} cards={loadError ? null : cards} scope={activeScope} resumePlan={mode === 'plan' ? resumePlan : undefined} />
        </>}
      </ScrollView> : <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroller} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (!scrollNext.current) return;
            scrollNext.current = false;
            scroller.current?.scrollToEnd({ animated: true });
          }}>
          {!turns.length && !pending && <Text style={{ ...font.sub, color: c.sub, marginHorizontal: 18, marginTop: 6 }}>
            {grouped.length < scope.length ? grouped.length + (grouped.length === 1 ? ' subject' : ' subjects') + ' · ' + new Set(scope.map(x => x.card.id)).size + ' videos' : scope.length >= 2 ? 'Comparing ' + scope.length + (scope.every(x => !x.entry) ? ' videos' : ' items') : scope.length ? 'Using your selected source'
              : ready ? 'Ask about ' + cards.length + (cards.length === 1 ? ' saved video' : ' saved videos') + ' or add a photo.' : 'Ask with a photo, a video or your saves.'}
          </Text>}
          {browsing && !pending && (needsSource || !!turns.length || hasAttachment) && <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: 18, marginTop: 12, gap: 8 }}>
            {needsSource && ready && <Pill text="Use all saves" onPress={() => chooseSource([])} />}
            {!!(turns.length || hasAttachment) && <Pill text="New question" icon="refresh" onPress={() => changeScope([])} />}
          </View>}
          {showPairShortcut && <PressableScale accessibilityRole="button" accessibilityLabel="Compare videos & items"
            onPress={() => setPicker('compare')} style={[s.sugg, { marginTop: 18, marginBottom: 0, backgroundColor: c.accentSoft }]}>
            <View style={[s.suggIcon, { backgroundColor: c.accent, width: 42, height: 42, borderRadius: 14 }]}>
              <Ionicons name="git-compare-outline" color={c.onAccent} size={22} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ ...font.headline, color: c.text }}>Compare videos & items</Text>
              <Text style={{ ...font.sub, color: c.sub }}>Choose what to compare. AI brings together details from across each video.</Text>
            </View>
            <Ionicons name="chevron-forward" color={c.accent} size={18} />
          </PressableScale>}
          {ready && !pending && !newVideo && !!scope.length && <ScopePanel key={scope.map(x => x.card.id + '/' + x.entry?.id).join('-')} scope={scope}
            add={setPlan} compare={() => setPicker('compare')} clear={i => chooseSource(scope.filter((_, n) => i !== n))} />}
          {loading ? <View style={s.answer}><Skeleton style={{ height: 16 }} /></View>
            : loadError ? <View style={[s.answer, { gap: 12, alignItems: 'flex-start' }]}>
                <Text style={{ color: c.bad }}>{loadError}</Text>
                <Pill text="Try again" onPress={() => setRetry(n => n + 1)} />
              </View>
            : !cards.length && !turns.length && !pending && !hasAttachment && !err ? <View style={[s.answer, { gap: 12, alignItems: 'flex-start' }]}>
                <Text style={s.answerText}>{waiting ? 'Your video is still processing. Check its progress or ask with a photo now.'
                  : blocked?.title_only ? 'Only the title was saved. Upload the video to ask about its content.'
                  : blocked ? 'No videos are ready. Retry a failed save or attach a file.'
                  : 'Add a photo to ask about it, or send a video link to save and explore your first clip.'}</Text>
                {!!blocked && <Pill text={waiting ? 'Check progress' : 'Open saved card'} onPress={() => router.push(`/item/${blocked.id}`)} />}
                <Pill text="Save a video" tone="accent" icon="add" onPress={() => router.navigate('/(tabs)/save')} />
              </View> : (
            <>
              {turns.map((turn, i) => <Exchange key={i} turn={turn} latest={i === turns.length - 1} cards={cards}
                recover={q.trim() ? undefined : () => setQ(turn.question)}
                onAnswer={top => {
                  if (answerIndex.current !== i) return;
                  answerIndex.current = -1;
                  scroller.current?.scrollTo({ y: Math.max(0, top - 8), animated: true });
                }} />)}
              {!needsSource && !turns.length && !pending && !err && !hasAttachment && !q.trim() && (
                <View style={{ marginTop: 26 }}>
                  <Text style={s.section}><Ionicons name={scope.length ? 'chatbubbles-outline' : 'sparkles'} color={c.accent} size={17} />  {scope.length ? 'Try asking' : 'Inspired by your saves'}</Text>
                  {prompts.map(t => (
                    <PressableScale accessibilityRole="button" key={t.text} onPress={() => {
                      if (t.card) { chooseSource([{ card: t.card }]); setQ(t.text); }
                      else setQ(t.text);
                    }} style={s.sugg}>
                      {t.preview
                        ? <Image source={{ uri: mediaUrl(t.preview) }} style={s.cover} />
                        : <View style={s.suggIcon}><Ionicons name={t.card ? TYPE_ICON[t.card.type] as IconName : 'sparkles-outline'} size={17} color={c.accent} /></View>}
                      <View style={{ flex: 1, gap: 4 }}>
                        {t.card && <Text numberOfLines={1} style={s.srcSub}>{t.card.title}</Text>}
                        <Text style={s.suggText} numberOfLines={3}>{t.text}</Text>
                      </View>
                      <Ionicons name="arrow-up-outline" size={17} color={c.accent} style={{ transform: [{ rotate: '45deg' }] }} />
                    </PressableScale>
                  ))}
                </View>
              )}
              {!turns.length && hasAttachment && !draft.audio && !pending && !err && (
                <View style={{ marginTop: 24, paddingHorizontal: 20, gap: 10 }}>
                  <Text style={{ ...font.headline, color: c.text }}>{parsedDraft.typed ? 'Ready to ask' : draft.photos.length ? 'Ask about the details' : 'Ask about this video'}</Text>
                  {parsedDraft.typed ? <Text style={{ ...font.callout, color: c.sub }}>
                    {newVideo ? 'This video will be saved in Library. Your question starts a separate chat.'
                      : parsedDraft.photosOnly ? 'Only the attached photos will be checked.'
                      : scope.length ? 'The answer will use your photos and the selected sources.'
                      : 'Saveful will look for matching details in your saved videos. You can check the source alongside your photo.'}
                  </Text> : (draft.photos.length ? (parsedDraft.photosOnly ? ['What can you read in these photos?', 'Summarize the visible details.']
                    : newVideo || scope.length ? ['Where does this appear in the video?', 'Which details match these photos?']
                    : ['Which saved moment looks like this?', 'What other details can you find in my saves?'])
                    : ['What are the main takeaways?', 'Turn the useful steps into a checklist.']).map(hint => (
                    <PressableScale key={hint} accessibilityRole="button" onPress={() => {
                      const parsed = parseDraft(q, draft, ready);
                      setQ(parsed.inline ? parsed.inline.url + ' ' + hint : hint);
                    }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }}>
                      <Ionicons name="arrow-forward-circle-outline" size={18} color={c.accent} />
                      <Text style={{ ...font.callout, color: c.sub, flex: 1 }}>{hint}</Text>
                    </PressableScale>
                  ))}
                </View>
              )}
              {!!pending && <View style={{ marginTop: 20 }}>
                {!!draft.photos.length && <View style={{ alignSelf: 'flex-end', marginRight: 16, marginBottom: 6 }}>
                  <Photos photos={draft.photos} />
                </View>}
                <Text style={s.question}>{pending}</Text>
                <View style={s.answer}>
                  <Skeleton style={{ height: 14 }} />
                  <Skeleton style={{ height: 14, marginTop: 10, width: '70%' }} />
                  <Text style={[s.srcSub, { marginTop: 14 }]} accessibilityLiveRegion="polite">{progress}</Text>
                </View>
              </View>}
              {!!err && <View style={[s.answer, { backgroundColor: c.badSoft, gap: 8 }]}>
                <Text accessibilityRole="alert" style={{ color: c.bad }}>{err}</Text>
                {!!draft.imported && <Pressable onPress={() => router.push(`/item/${draft.imported!.id}`)}>
                  <Text style={s.cardLinkText}>Open saved card</Text>
                </Pressable>}
              </View>}
            </>
          )}
        </ScrollView>
        {browsing && !pending && <AskComposer key={composerId} q={q} setQ={editText} draft={draft} update={updateDraft}
          hasSaves={ready} scoped={!!scope.length} needsSource={needsSource}
          selection={(grouped.length > 1 ? grouped.length + (scope.every(x => !x.entry) ? ' videos: ' : ' items: ') : '')
            + grouped.map(x => x.name).join(' + ')}
          choose={() => setPicker('choose')} clear={() => chooseSource([])} followUp={!!turns.length} send={() => ask()} />}
        {!!pending && <Pressable accessibilityRole="button" onPress={stopWaiting} style={{ padding: 16 }}>
          <Text style={{ ...font.callout, textAlign: 'center', color: c.accent }}>Stop waiting</Text>
        </Pressable>}
      </KeyboardAvoidingView>}
      </Reveal>
      {showHistory && <ChatHistory scope={activeScope} close={() => setShowHistory(false)} open={openChat}
        deleted={id => { if (id === thread.current) changeScope([]); }} />}
      {picker === 'choose' && <ScopePicker cards={cards} close={() => setPicker(null)} select={x => chooseSource([x])} />}
      {picker === 'compare' && <ComparePicker cards={cards} fromVideo={mode === 'compare' && !!itemId}
        initial={suggested && mode === 'compare' ? suggested.map(card => ({ card })) : scope}
        close={() => { setPicker(null); setSuggested(undefined); }} select={next => {
          setSuggested(undefined);
          chooseSource(next);
          if (activeScope) void learnPreference(activeScope, [...new Set(next.flatMap(x => topicsFor(x.card)))], 'compare').catch(() => {});
        }} />}
      {plan?.entry && <PlanPicker visible card={plan.card} entry={plan.entry} onClose={() => setPlan(undefined)} />}
    </SafeAreaView>
  );
}

const styles = (c: Palette) => ({
  page: { paddingBottom: 18, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  question: { ...font.callout, color: c.text, alignSelf: 'flex-end' as const, marginHorizontal: 16, maxWidth: '88%' as const,
    backgroundColor: c.accentSoft, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 20, borderBottomRightRadius: 5 },
  section: { ...font.headline, color: c.text,
             marginHorizontal: 20, marginBottom: 8 },
  sugg: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, marginHorizontal: 16, marginBottom: 8,
          backgroundColor: c.card, borderRadius: 16, padding: 14 },
  suggIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.accentSoft, alignItems: 'center' as const,
              justifyContent: 'center' as const },
  suggText: { ...font.callout, color: c.text },
  answer: { marginHorizontal: 16, marginTop: 18, backgroundColor: c.card, borderRadius: 20, padding: 18, ...shadow(c) },
  answerHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginBottom: 8 },
  answerLabel: { ...font.sub, fontWeight: '700' as const, color: c.accent },
  answerText: { ...font.body, color: c.text },
  cover: { width: 72, height: 58, borderRadius: 10, backgroundColor: c.fill },
  srcSub: { ...font.caption, color: c.sub, flexShrink: 1 },
  hint: { ...font.caption, color: c.sub, marginTop: 10 },
  cardLinkText: { color: c.accent, fontSize: 14, fontWeight: '600' as const },
  searched: { ...font.caption, color: c.faint, textAlign: 'center' as const, marginTop: 14 },
});
