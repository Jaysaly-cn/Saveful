import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { StudyFlow } from './StudyFlow';
import { api, Card } from '../lib/api';
import { pendingStep } from '../lib/continueState';
import { canDraftFrom, editEntry, Plan, PlanItem, planScope, rememberStep, usePlans } from '../lib/plans';
import { planKey, resolvePlanSource } from '../lib/planSources';
import { recordTrial } from '../lib/trial';
import { font, useTheme } from '../lib/theme';
import { Preview } from './VideoFrames';
import { NewPlan, PlanProgress } from './PlanPicker';
import { PlanDraftEditor } from './PlanDraft';
import { Button, IconName, Panel, Skeleton } from './ui';

export function PlansView({ cards, scope, resumePlan, initial, clearInitial }: { initial?: Card[]; clearInitial: () => void; cards: Card[] | null; scope?: string; resumePlan?: string }) {
  const { c } = useTheme();
  const { plans, scope: localScope, error, busy, change } = usePlans();
  const [study, setStudy] = useState<{ card: Card; item: PlanItem }>();
  const [studyError, setStudyError] = useState('');
  const [creating, setCreating] = useState(false);
  const [starter, setStarter] = useState('');
  const [draftScope, setDraftScope] = useState<string | undefined>(initial ? scope : undefined);
  useFocusEffect(useCallback(() => () => {
    setStudy(undefined);
    setDraftScope(undefined);
    setStarter('');
    setCreating(false);
  }, []));
  const sources = useMemo(() => cards && localScope === scope
    ? new Map(cards.map(card => [card.id, card])) : null, [cards, localScope, scope]);

  const ideas = useMemo(() => {
    if (!sources || plans?.length !== 0) return [];
    const available = Array.from(sources.values()).filter(canDraftFrom);
    return [
      { icon: '🍳', title: 'Plan a meal', type: 'recipe',
        goal: 'Pick two dishes from my saved recipes and make a shopping list and prep order.' },
      { icon: '📷', title: 'Prepare a photo shoot', type: 'photography',
        goal: 'Make a shoot checklist from my photography videos, including the setup and lighting.' },
      { icon: '🗺️', title: 'Plan a day out', type: 'place',
        goal: 'Find places in the same city in my saves and put together a one-day itinerary.' },
      { icon: '🛍️', title: 'Shortlist products', type: 'product',
        goal: 'Use my saved product reviews to make a checklist for choosing what to buy.' },
      { icon: '📚', title: 'Make a study plan', type: 'knowledge',
        goal: 'Choose two related lessons from my saves and plan a short practice session.' },
    ].filter(idea => available.filter(card => idea.type === 'photography'
      ? /photography|photo shoot|camera setup/i.test(card.title) : card.type === idea.type).length >= 2).slice(0, 3);
  }, [sources, plans]);

  function control(icon: IconName, label: string, onPress: () => void, disabled = false) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={busy || disabled}
        onPress={onPress} style={{ padding: 13, opacity: disabled ? 0.3 : 1 }}>
        <Ionicons name={icon} size={18} color={icon === 'trash-outline' ? c.bad : c.sub} />
      </Pressable>
    );
  }

  const latest = plans?.find(plan => resumePlan ? plan.id === resumePlan : !!plan.lastOpened);
  const lastStep = latest?.items.find(step => planKey(step) === latest.lastOpened);
  const resume = resumePlan && latest ? pendingStep(latest)
    : lastStep?.done ? latest?.items.find(item => !item.done) : lastStep;
  const verified = resume && resolvePlanSource(resume, sources?.get(resume.itemId));

  async function toggle(plan: Plan, item: PlanItem) {
    if (busy || !resolvePlanSource(item, sources?.get(item.itemId))) return;
    const saved = await change(list => {
      const stored = list.find(p => p.id === plan.id)?.items.find(i => planKey(i) === planKey(item));
      if (!stored || stored.done !== item.done) throw new Error('Plan changed');
      return editEntry(list, plan.id, item, 'toggle');
    });
    if (saved && !item.done && scope === await planScope().catch(() => null)) {
      void recordTrial('plan_step', { id: item.itemId, created_at: item.createdAt });
    }
  }

  function open(plan: Plan, item: PlanItem) {
    const source = resolvePlanSource(item, sources?.get(item.itemId));
    if (!source || busy) return;
    // Persist the exact row, not an index that changes during reorder.
    void change(list => rememberStep(list, plan.id, item));
    if (item.study) {
      setStudyError('');
      void api.get(item.itemId).then(async card => {
        if (scope !== await planScope()) return;
        if (!resolvePlanSource(item, card)) throw new Error();
        setStudy({ card, item });
      }).catch(() => setStudyError('Source unavailable or changed. Reopen your plan to review it.'));
    } else router.push({ pathname: '/item/[id]', params: source.params });
  }

  function renderEntry(plan: Plan, item: PlanItem, index: number) {
    const card = sources?.get(item.itemId);
    const source = resolvePlanSource(item, card);
    const changed = !!sources && !source;
    const review = changed && card?.created_at === item.createdAt && (card.status === 'done' || card.status === 'partial');
    const isGuide = !!item.guideVersion;
    const meta = item.study ? [item.study.kind === 'settings' ? item.study.lines.slice(1).map(l => l.label).join(' · ') : '',
      item.time, item.title].filter(Boolean).join(' · ') : isGuide
      ? source && card?.guide ? `Guide · ${card.guide.steps.length} steps` : 'Guide'
      : [item.time, item.action ? item.name : item.kind, item.title].filter(Boolean).join(' · ');
    const name = item.action || item.savedName || item.name;
    const edit = (action: Parameters<typeof editEntry>[3]) => {
      void change(list => editEntry(list, plan.id, item, action));
    };
    return (
      <View key={planKey(item)}
        style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: 12, marginTop: 8 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={name} aria-checked={item.done}
            disabled={busy || !source} onPress={() => void toggle(plan, item)} hitSlop={6}>
            <Ionicons name={item.done ? 'checkmark-circle' : 'ellipse-outline'} size={26}
              color={item.done ? c.accent : c.faint} />
          </Pressable>
          <Pressable accessibilityRole="button" disabled={!source || busy}
            accessibilityLabel={source ? (isGuide ? 'Open guide ' : 'View source ') + [item.time, name].filter(Boolean).join(' · ') : 'Source unavailable'}
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            onPress={() => open(plan, item)}>
            {source && <Preview path={source.preview} size={48} />}
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ ...font.headline, color: item.done ? c.sub : c.text,
                textDecorationLine: item.done ? 'line-through' : 'none' }}>{name}</Text>
              <Text style={{ ...font.sub, color: c.sub }} numberOfLines={2}>{meta}</Text>
              {source && !item.study && item.time && !source.preview && <Text style={{ ...font.caption, color: c.sub }}>
                Text only · No frame at this time
              </Text>}
              {changed && <Text style={{ ...font.sub, color: c.warn }}>
                {review ? 'Source changed · review and add again' : 'Source unavailable'}
              </Text>}
            </View>
            {!!source && <Ionicons name="chevron-forward" size={17} color={c.sub} />}
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
          {review && <Pressable accessibilityRole="button" disabled={busy}
            onPress={() => router.push({ pathname: '/item/[id]', params: { id: String(item.itemId) } })}
            style={{ flex: 1, paddingVertical: 12 }}>
            <Text style={{ ...font.callout, color: c.accent }}>Review save</Text>
          </Pressable>}
          {control('arrow-up', 'Move up', () => edit('up'), index === 0)}
          {control('arrow-down', 'Move down', () => edit('down'), index === plan.items.length - 1)}
          {control('trash-outline', 'Remove from plan', () => edit('remove'))}
        </View>
      </View>
    );
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 32 }}>
      {!!studyError && <Text style={{ ...font.callout, color: c.warn }}>{studyError}</Text>}
      {study?.item.study && <StudyFlow card={study.card} start={{ tool: study.item.study.kind, initial: study.item.study }}
        close={() => setStudy(undefined)} />}
      {!cards && <Text style={{ ...font.sub, color: c.warn }}>
        Couldn’t check sources. Your saved progress is still on this device.
      </Text>}
      {resumePlan && sources && plans && (!latest || (!verified && latest.items.some(item => !item.done))) &&
        <Text style={{ ...font.sub, color: c.warn }}>This step is unavailable. Review your plan below.</Text>}
      {resumePlan && latest && !!latest.items.length && latest.items.every(item => item.done) &&
        <Text style={{ ...font.callout, color: c.good }}>Plan complete · {latest.name}</Text>}
      {latest && resume && verified &&
        <View
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.accentSoft, padding: 14,
            borderRadius: 16, gap: 10, marginBottom: 10 }}>
          {resumePlan ? <Pressable accessibilityRole="checkbox" aria-checked={false}
            accessibilityLabel={`Complete step ${latest.items.indexOf(resume) + 1}`} disabled={busy}
            onPress={() => void toggle(latest, resume)} hitSlop={8} style={{ paddingVertical: 10, paddingRight: 4 }}>
            <Ionicons name="ellipse-outline" color={c.accent} size={26} />
          </Pressable> : <Ionicons name="return-up-forward" color={c.accent} size={20} />}
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => open(latest, resume)}
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text numberOfLines={1} style={{ ...font.sub, color: c.accent, fontWeight: '600' }}>
                {resumePlan ? `Step ${latest.items.indexOf(resume) + 1} of ${latest.items.length}` : 'Continue'} · {latest.name}
              </Text>
              <Text numberOfLines={2} style={{ ...font.callout, color: c.text }}>
                {[resume.time, resume.action || resume.savedName || resume.name].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" color={c.accent} size={16} />
          </Pressable>
        </View>}
      <Button title="Plan with AI" icon="sparkles-outline" onPress={() => setDraftScope(scope)}
        disabled={!plans || !sources || busy} />
      {draftScope && draftScope === scope && plans && sources && (
        <PlanDraftEditor initial={initial} initialGoal={initial ? undefined : starter} scope={draftScope} sources={sources} plans={plans} change={change}
          onClose={() => { setDraftScope(undefined); setStarter(''); clearInitial(); }} />
      )}
      <Button title="New plan" icon="add" kind="secondary" onPress={() => setCreating(true)} disabled={!plans} />
      {creating && <NewPlan onClose={() => setCreating(false)} />}
      <Text style={{ ...font.sub, color: c.sub, marginTop: 10 }}>Private · Saved on this device</Text>
      {!!error && <Text style={{ ...font.callout, color: c.bad }}>{error}</Text>}
      {!plans && !error && <Skeleton style={{ height: 100, borderRadius: 16, marginTop: 14 }} />}
      {plans?.length === 0 && !!ideas.length && <Panel icon="sparkles-outline" title="Ideas from your saves">
        <Text style={{ ...font.callout, color: c.sub, marginBottom: 10 }}>Pick a goal to edit before generating a plan.</Text>
        {ideas.map(idea => <Pressable key={idea.type} disabled={busy} accessibilityRole="button"
          accessibilityLabel={idea.title} onPress={() => { setStarter(idea.goal); setDraftScope(scope); }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderColor: c.line, paddingVertical: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 23 }}>{idea.icon}</Text>
          </View>
          <Text style={{ ...font.callout, color: c.text, fontWeight: '600', flex: 1 }}>{idea.title}</Text>
          <Ionicons name="arrow-forward" size={18} color={c.accent} />
        </Pressable>)}
      </Panel>}
      {plans?.length === 0 && !ideas.length && <Panel icon="map-outline" title="Plan with your saved videos">
        <Text style={{ ...font.callout, color: c.sub }}>Add a guide, highlight or moment from a saved video, or keep a source from Ask.</Text>
      </Panel>}
      {plans?.map(plan => (
        <Panel key={plan.id} title={plan.name} icon={plan.items.length && plan.items.every(item => item.done) ? 'checkmark-done-circle' : 'list-outline'}>
          {plan.mode === 'mock' && <Text style={{ ...font.sub, color: c.warn }}>Mock plan</Text>}
          <PlanProgress plan={plan} />
          {plan.items.map((item, i) => renderEntry(plan, item, i))}
        </Panel>
      ))}
    </View>
  );
}
