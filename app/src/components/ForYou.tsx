import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Card } from '../lib/api';
import { learnPreference, usePersonalMemory } from '../lib/personalMemory';
import { canDraftFrom, planScope } from '../lib/plans';
import { prepareSuggestion, visibleIdeas } from '../lib/suggestionRoute';
import { rankSuggestions, Suggestion } from '../lib/suggestions';
import { font, useTheme } from '../lib/theme';
import { LibraryImage, videoTitle } from './ItemCard';
import { GradientFill } from './ui';

const kinds = { intent: 'Recent saves', related: 'Connections', rediscover: 'Rediscover' };
const muted = { intent: 'recent comparisons', related: 'connections', rediscover: 'rediscoveries' };

export function ForYou({ cards, exclude, scope }: { cards: Card[]; exclude: number[]; scope: string }) {
  const memory = usePersonalMemory();
  const prefs = memory.scope === scope ? memory.state : undefined;
  const { c } = useTheme();
  const [selected, select] = useState('');
  const [notice, setNotice] = useState<{ id: string; kind: Suggestion['kind']; text: string }>();
  const [issue, setIssue] = useState(false);
  const [busy, setBusy] = useState(false);
  // One stable clock per focused Library visit, including feedback and re-ranking.
  const [now] = useState(Date.now);
  const weights = prefs?.weights;
  const enabled = prefs?.enabled;
  const ranked = useMemo(() => enabled && weights ? rankSuggestions(cards, weights, now) : [],
    [cards, enabled, weights, now]);
  if (!prefs?.enabled) return null;
  const ideas = visibleIdeas(ranked, prefs, exclude, now);
  const idea = ideas.find(v => v.id === selected) ?? ideas[0];
  const feedback = async (target: Pick<Suggestion, 'id' | 'kind'>, action: 'later' | 'mute' | 'dismiss' | 'undo' | 'useful') => {
    if (busy) return;
    setBusy(true);
    setIssue(false);
    try {
      await memory.feedback(target.id, target.kind, action);
      if (action === 'useful') {
        void learnPreference(scope, [idea.topic], 'useful').catch(() => {});
      } else if (action === 'undo') {
        select(target.id);
        setNotice(undefined);
      } else {
        setNotice({ id: target.id, kind: target.kind, text: action === 'later' ? 'Hidden for a day' : action === 'mute'
          ? 'Muted ' + muted[target.kind] : 'Hidden for 30 days' });
      }
    } catch { setIssue(true); }
    finally { setBusy(false); }
  };
  if (!notice && !idea) return null;
  return <View style={{ marginHorizontal: 16, marginTop: 10, borderRadius: 17, backgroundColor: c.card,
    borderWidth: 1, borderColor: c.line, paddingHorizontal: 13, paddingVertical: 6 }}>
    {notice ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ flex: 1, ...font.sub, color: c.sub }} accessibilityLiveRegion="polite">{notice.text}</Text>
      <Pressable disabled={busy} accessibilityRole="button" onPress={() => void feedback(notice, 'undo')} style={{ paddingVertical: 10 }}>
        <Text style={{ ...font.callout, color: c.accent }}>Undo</Text>
      </Pressable>
      <Pressable disabled={busy} accessibilityLabel="Close message" accessibilityRole="button" onPress={() => setNotice(undefined)} style={{ padding: 8 }}>
        <Ionicons name="close" size={18} color={c.sub} />
      </Pressable>
    </View> : <Idea key={idea.id} idea={idea} scope={scope} useful={prefs.useful.includes(idea.id)} busy={busy}
      preference={prefs.pinned.includes(idea.topic) ? 'Pinned topic' : prefs.learned.some(x => x.topic === idea.topic) ? 'Based on your activity' : ''}
      respond={action => void feedback(idea, action)}
      next={ideas.length < 2 ? undefined : () => { select(ideas[(ideas.indexOf(idea) + 1) % ideas.length].id); setIssue(false); }} />}
    {issue && <Text accessibilityRole="alert" style={{ ...font.sub, color: c.bad }}>Couldn’t save that choice. Try again.</Text>}
  </View>;
}

function Idea({ idea, scope, useful, busy, respond, next, preference }: {
  idea: Suggestion; scope: string; preference: string; useful: boolean; busy: boolean;
  respond: (action: 'later' | 'dismiss' | 'mute' | 'useful') => void; next?: () => void;
}) {
  const { c } = useTheme();
  const [expanded, expand] = useState(false);
  const [failed, setFailed] = useState(false);
  const { entry, cards, kind } = idea;
  const canPlan = cards.length > 1 && cards.every(canDraftFrom);
  const primary = kind === 'rediscover' ? 'source' : kind === 'related' && canPlan ? 'plan' : 'compare';
  async function open(action: 'plan' | 'compare' | 'source', card = cards[0]) {
    if (scope !== await planScope().catch(() => undefined)) { setFailed(true); return; }
    if (action === 'source') {
      router.push({ pathname: '/item/[id]', params: { id: String(card.id), created: card.created_at,
        version: card.source_version, ...(kind === 'rediscover' && entry && { entryId: entry.id }) } });
    } else {
      router.push({ pathname: '/(tabs)/ask', params: { mode: action, nonce: prepareSuggestion(scope, action, cards) } });
    }
  }
  const actions = { source: entry?.t ? 'Revisit ' + entry.t : 'View save', compare: 'Compare ' + cards.length + ' videos', plan: 'Plan together' };
  const button = (label: string, press: () => void, active = false) => <Pressable accessibilityRole="button"
    disabled={busy || active} onPress={press} style={{ justifyContent: 'center', minHeight: 38 }}>
    <Text style={{ ...font.sub, color: active ? c.good : c.sub, fontWeight: '600' }}>{label}</Text>
  </Pressable>;
  return <>
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
      <Ionicons name="sparkles" size={15} color={c.accent} />
      <Text style={{ ...font.sub, fontWeight: '700', color: c.accent }}>For you</Text>
      <Text style={{ flex: 1, ...font.caption, color: c.sub }}>·  {kinds[kind]}</Text>
      {!!next && <Pressable accessibilityRole="button" accessibilityLabel="Next suggestion" disabled={busy}
        style={{ minWidth: 38, minHeight: 34, alignItems: 'flex-end', justifyContent: 'center' }} onPress={next}>
        <Ionicons name="arrow-forward-circle-outline" size={23} color={c.accent} />
      </Pressable>}
    </View>
    <Pressable accessibilityRole="button" onPress={() => expand(!expanded)} accessibilityState={{ expanded }}
      style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 3 }}>
      <LibraryImage card={cards[0]} frame={entry?.frame_url} time={entry?.t} width={78} height={52} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ ...font.headline, color: c.text }} numberOfLines={expanded ? undefined : 2}>{idea.title}</Text>
        <Text style={{ ...font.sub, color: c.sub }} numberOfLines={expanded ? undefined : 2}>{idea.reason}</Text>
      </View>
    </Pressable>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8, paddingTop: 5 }}>
      <Pressable accessibilityRole="button" onPress={() => void open(primary)}
        style={{ paddingVertical: 9, paddingHorizontal: 15, borderRadius: 12, backgroundColor: c.accent }}>
        <GradientFill radius={12} />
        <Text style={{ ...font.sub, color: c.onAccent, fontWeight: '700' }}>{actions[primary]}</Text>
      </Pressable>
      {button(expanded ? 'Show less' : 'Why this?', () => expand(!expanded))}
      {button('Later', () => respond('later'))}
    </View>
    {expanded && <View style={{ marginTop: 6, borderTopWidth: 1, borderColor: c.line, paddingTop: 10 }}>
      <Text style={{ ...font.sub, color: c.sub }}>{preference ? preference + ' · ' : ''}{idea.topic} · {cards.length === 1 ? '1 saved video' : cards.length + ' saved videos'}</Text>
      {cards.map(card => <Pressable key={card.id} accessibilityRole="button" onPress={() => void open('source', card)}
        style={{ flexDirection: 'row', gap: 10, minHeight: 46, alignItems: 'center', paddingVertical: 6 }}>
        <LibraryImage card={card} frame={entry?.frame_url} time={entry?.t} width={48} height={43} />
        <Text style={{ flex: 1, ...font.callout, color: c.text }} numberOfLines={3}>{videoTitle(card)}</Text>
        <Ionicons name="chevron-forward" color={c.sub} size={15} />
      </Pressable>)}
      <View style={{ flexDirection: 'row', columnGap: 15, flexWrap: 'wrap' }}>
        {canPlan && (primary === 'plan' ? button(actions.compare, () => void open('compare')) : button(actions.plan, () => void open('plan')))}
        {button(useful ? 'Marked useful' : 'Useful', () => respond('useful'), useful)}
        {button('Hide for 30 days', () => respond('dismiss'))}
        {button('Mute ' + muted[kind], () => respond('mute'))}
      </View>
    </View>}
    {failed && <Text style={{ ...font.sub, color: c.bad }}>Reopen your library to check these saves.</Text>}
  </>;
}
