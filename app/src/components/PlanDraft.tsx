import { Ionicons } from '@expo/vector-icons';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, Card, PlanDraft } from '../lib/api';
import { learnPreference } from '../lib/personalMemory';
import { draftGoal } from '../lib/smartDefaults';
import { topicsFor } from '../lib/suggestions';
import { canDraftFrom, createDraftPlan, draftItems, Plan, planScope, usePlans } from '../lib/plans';
import { font, Palette, useStyles, useTheme } from '../lib/theme';
import { videoTitle } from './ItemCard';
import { Preview, previewOf } from './VideoFrames';
import { Button, IconName, Pill } from './ui';

type Props = {
  initial?: Card[]; initialGoal?: string; scope: string; sources: Map<number, Card>; plans: Plan[];
  change: ReturnType<typeof usePlans>['change']; onClose: () => void;
};

// Web text areas keep a fixed height, so long AI steps were cut off. Grow with the text instead.
function GrowingInput(props: React.ComponentProps<typeof TextInput>) {
  const [height, setHeight] = useState(0);
  return <TextInput {...props} multiline scrollEnabled={false}
    onContentSizeChange={e => setHeight(Math.ceil(e.nativeEvent.contentSize.height))}
    // Web reports scrollHeight (padding included, border not); native reports the text alone.
    style={[props.style, height ? { height: height + (Platform.OS === 'web' ? 2 : 24) } : { minHeight: 72 }]} />;
}

export function PlanDraftEditor({ initial, initialGoal, scope, sources, plans, change, onClose }: Props) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [automatic, setAutomatic] = useState(!initial);
  const [customGoal, setGoal] = useState(initialGoal || undefined);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Card[]>(initial ?? []);
  const [draft, setDraft] = useState<PlanDraft>();
  const [beforeRemoval, setBeforeRemoval] = useState<PlanDraft>();
  const [instruction, setInstruction] = useState('');
  const [history, setHistory] = useState<{ draft: PlanDraft; instruction: string }[]>([]);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<'generate' | 'revise' | 'save'>();
  const busy = !!operation;
  const active = useRef(true);
  const locked = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const choices = useMemo(() => {
    const available = Array.from(sources.values()).filter(canDraftFrom);
    if (!initial) return available;
    const order = new Map(initial.map((card, i) => [card.id, i]));
    return available.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  }, [initial, sources]);
  const suggestedGoal = automatic ? '' : draftGoal(selected,
    selected.every(card => topicsFor(card).includes('Photography')),
    selected.every(card => topicsFor(card).includes('Coffee')));
  const goal = customGoal ?? suggestedGoal;
  const filtered = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return !query ? choices : choices.filter(card =>
      [videoTitle(card), ...card.tags, ...(card.entries ?? []).map(entry => entry.name)]
        .some(text => text.toLowerCase().includes(query)));
  }, [choices, filter]);
  const stale = (!automatic || !!draft) && selected.some(card => {
    const current = sources.get(card.id);
    return !current || !canDraftFrom(current) || current.created_at !== card.created_at
      || current.source_version !== card.source_version;
  });
  const duplicate = draft && plans.some(p => p.name.toLowerCase() === draft.title.trim().toLowerCase());
  const issue = stale ? 'A selected video changed. Choose your videos again.'
    : draft ? !draft.title.trim() ? 'Enter a plan name.'
      : draft.steps.some(step => !step.action.trim()) ? 'Enter an action for every step.'
      : new Set(draft.steps.map(step => step.item_id)).size < 2 ? 'Keep steps from at least two videos.' : ''
    : '';
  const ready = !issue && !duplicate && (draft || (goal.trim() && choices.length >= 2 && (automatic || (selected.length >= 2 && selected.length <= 8))));
  const tooLong = draft?.steps.some(step => step.action.length > 320);
  const canRevise = !!draft && !issue && !tooLong && !!instruction.trim();

  function close() {
    if (locked.current && draft) return;
    active.current = false;
    onClose();
  }

  async function submit(revise = false) {
    if (locked.current || !(revise ? canRevise : ready)) return;
    locked.current = true;
    Keyboard.dismiss();
    setOperation(revise ? 'revise' : draft ? 'save' : 'generate');
    setError('');
    try {
      const current = await planScope();
      if (!active.current) return;
      if (current !== scope) return onClose();
      if (!draft || revise) {
        let picked = selected;
        if (!draft && automatic) {
          const response = await api.planSources(goal.trim());
          if (!active.current || await planScope() !== scope) return;
          picked = response.sources.flatMap(ref => {
            const card = sources.get(ref.item_id);
            return card && card.source_version === ref.source_version ? [card] : [];
          });
          setSelected(picked);
          if (picked.length < 2) {
            setError('Found fewer than two relevant videos. Try a specific topic or choose videos yourself.');
            return;
          }
        }
        const result = await api.draftPlan(goal.trim(), picked.map(card => ({
          item_id: card.id, created_at: card.created_at, source_version: card.source_version,
        })), revise && draft ? { instruction: instruction.trim(), draft } : undefined);
        const afterRequest = await planScope();
        if (!active.current) return;
        if (afterRequest !== scope) return onClose();
        draftItems(result, picked);
        if (!result.title.trim()) throw new Error('Missing title');
        if (draft) {
          setHistory(previous => [...previous, { draft, instruction }]);
          setInstruction('');
          setBeforeRemoval(undefined);
        }
        setDraft({ ...result, title: result.title.trim() });
      } else {
        const ids = [...new Set(draft.steps.map(step => step.item_id))];
        const fresh = await Promise.all(ids.map(id => api.get(id)));
        const afterCheck = await planScope();
        if (!active.current) return;
        if (afterCheck !== scope) return onClose();
        // Check again inside the serialized transaction for concurrent same-name saves.
        const [plan] = createDraftPlan(plans, draft, selected, fresh);
        const ok = await change(list => {
          if (list.some(p => p.name.toLowerCase() === plan.name.toLowerCase())) throw new Error('Duplicate plan');
          return [plan, ...list];
        });
        if (ok) {
          void learnPreference(scope, [...new Set(fresh.flatMap(topicsFor))], 'plan').catch(() => {});
          onClose();
        }
        else setError('Couldn’t save. Check the plan name and try again.');
      }
    } catch (failure) {
      if (!active.current) return;
      const message = failure instanceof Error ? failure.message : '';
      if (/^(Not enough matching steps|A selected video|The sources changed)/.test(message)) setError(message);
      else if (revise) setError('Couldn’t revise the draft. Your edits are still here. Try again.');
      else if (draft) setError('Couldn’t verify the sources. Retry or refresh your library and choose videos again.');
      else setError('Couldn’t build a draft. Check your connection and selected videos, then retry.');
    } finally {
      locked.current = false;
      if (active.current) setOperation(undefined);
    }
  }

  function choose(cards: Card[]) {
    setSelected(cards);
    setError('');
  }

  const setup = (
    <View style={{ gap: 8 }}>
      <Text style={s.label}>Goal and constraints</Text>
      <TextInput accessibilityLabel="Goal and constraints" multiline maxLength={500} value={goal} editable={!busy}
        placeholder="What do you want to do? Include any limits on time, budget or equipment."
        placeholderTextColor={c.sub} style={[s.input, { minHeight: 104 }]}
        onChangeText={text => { setGoal(text); setError(''); }} />
      {!!suggestedGoal && customGoal === undefined && <Text style={s.hint}>Suggested from your selection. Edit this goal before generating if needed.</Text>}
      {!!suggestedGoal && !goal && <Pressable accessibilityRole="button" disabled={busy}
        onPress={() => setGoal(suggestedGoal)} style={{ minHeight: 40, justifyContent: 'center' }}>
        <Text style={s.link}>Try “{suggestedGoal}”</Text>
      </Pressable>}
      <View style={[s.row, { marginVertical: 6, flexWrap: 'wrap' }]}>
        <Pill text="Find in my saves" selected={automatic} icon="sparkles-outline"
          onPress={() => { if (!busy) { setAutomatic(true); choose([]); } }} />
        <Pill text="Choose myself" selected={!automatic} onPress={() => { if (!busy) { setAutomatic(false); setError(''); } }} />
      </View>
      {automatic ? <Text style={s.hint}>{choices.length < 2 ? 'Save at least two videos with entries first.'
        : 'Search ' + choices.length + ' available saves for your goal. Up to 8 matching videos will inform the draft. You can review and change the sources.'}</Text> : <>
      <View style={s.row}>
        <Text style={[s.label, { flex: 1 }]}>Choose 2–8 videos</Text>
        {choices.length >= 2 && choices.length <= 8 && (
          <Pressable accessibilityRole="button" disabled={busy} hitSlop={6}
            onPress={() => choose(selected.length === choices.length ? [] : choices)}>
            <Text style={s.link}>{selected.length === choices.length ? 'Clear all' : 'Select all'}</Text>
          </Pressable>
        )}
      </View>
      <Text style={s.hint}>{choices.length < 2
        ? 'You need at least two saved videos with entries. Save more videos or create a plan manually.'
        : 'AI will use your goal and entries from the videos you select. Review the draft before saving.'}</Text>
      {choices.length > 8 && <TextInput accessibilityLabel="Filter plan sources" value={filter} onChangeText={setFilter}
        placeholder="Find a video by title, tag or entry" placeholderTextColor={c.sub} style={s.input} editable={!busy} />}
      {!filtered.length && !!filter && <Text style={s.hint}>No matching videos. Try another word.</Text>}
      {!!selected.length && (!initial || !!filter) && <Text style={s.selected}>{selected.map(videoTitle).join(' • ')}</Text>}
      {stale && <Pressable accessibilityRole="button" onPress={() => choose([])}><Text style={s.link}>Clear selection</Text></Pressable>}
      </>}
    </View>
  );

  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.page}>
          <View style={s.row}>
            <Text accessibilityRole="header" style={s.heading}>{draft ? 'Review draft' : 'Plan with AI'}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={busy && !!draft}
              onPress={close} style={s.control}>
              <Ionicons name="close-outline" size={26} color={c.text} />
            </Pressable>
          </View>
          {draft ? (
            <DraftSteps draft={draft} selected={selected} busy={busy}
              update={next => {
                setBeforeRemoval(next.steps.length < draft.steps.length ? draft : undefined);
                setDraft(next);
                setError('');
              }}>
              <TextInput accessibilityLabel="Revision instructions" value={instruction} maxLength={500}
                placeholder="What should change?" multiline editable={!busy} placeholderTextColor={c.sub}
                style={[s.input, { minHeight: 64 }]} onChangeText={value => { setInstruction(value); setError(''); }} />
              {tooLong && <Text style={s.error}>Shorten each action to 320 characters or fewer to revise with AI.</Text>}
              <View style={s.revision}>
                <Pressable accessibilityRole="button" disabled={busy || !canRevise}
                  style={[s.reviseButton, { opacity: busy || !canRevise ? 0.55 : 1 }]} onPress={() => void submit(true)}>
                  <Ionicons name="sparkles-outline" size={17} color={c.accent} />
                  <Text style={s.link}>Revise draft</Text>
                </Pressable>
                {!!history.length && <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
                  const previous = history[history.length - 1];
                  setDraft(previous.draft);
                  setInstruction(previous.instruction);
                  setHistory(history.slice(0, -1));
                  setBeforeRemoval(undefined);
                  setError('');
                }}><Text style={s.link}>Undo revision</Text></Pressable>}
              </View>
            </DraftSteps>
          ) : (
            <FlatList style={{ flex: 1 }} keyboardShouldPersistTaps="handled" data={automatic ? [] : filtered}
              ListHeaderComponent={setup} keyExtractor={card => String(card.id)}
              renderItem={({ item }) => {
                const checked = selected.some(x => x.id === item.id);
                const disabled = busy || (!checked && selected.length >= 8);
                const entries = item.entries ?? [];
                return (
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
                    onPress={() => choose(checked ? selected.filter(x => x.id !== item.id) : [...selected, item])}
                    style={[s.video, { opacity: disabled && !busy ? 0.5 : 1 }]}>
                    <Preview path={item.frames[0]?.url || item.video.thumbnail_url} size={52} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.name} numberOfLines={2}>{videoTitle(item)}</Text>
                      <Text style={s.hint} numberOfLines={2}>{entries.slice(0, 3).map(e => e.name).join(', ')}</Text>
                    </View>
                    <Ionicons name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={23} color={checked ? c.accent : c.sub} />
                  </Pressable>
                );
              }} />
          )}
          <View style={s.footer}>
            {!!(issue || error || duplicate) && <Text accessibilityRole="alert" style={s.error}>
              {issue || error || 'A plan with this name already exists.'}
            </Text>}
            {busy ? <Text accessibilityLiveRegion="polite" style={s.hint}>
              {operation === 'revise' ? 'Revising your draft…' : draft ? 'Checking sources…' : automatic ? 'Finding matching saves and drafting…' : 'Building your draft…'}
            </Text>
              : draft ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                <Pressable accessibilityRole="button" onPress={() => {
                  setHistory([]); setInstruction(''); setBeforeRemoval(undefined); setDraft(undefined);
                  setAutomatic(false); setError(''); if (stale) choose([]);
                }}><Text style={s.link}>Back to sources</Text></Pressable>
                {beforeRemoval && <Pressable accessibilityRole="button" onPress={() => {
                  setDraft(beforeRemoval); setBeforeRemoval(undefined);
                }}><Text style={s.link}>Undo removal</Text></Pressable>}
              </View>
                : <Text style={s.hint}>{automatic ? 'Review before saving' : selected.length + ' of 8 selected' + (initial && !goal.trim() ? ' · Add a goal to continue' : '')}</Text>}
            <Button title={draft ? 'Save plan' : error ? 'Retry draft' : 'Generate draft'} busy={busy}
              icon={draft ? 'checkmark' : 'sparkles-outline'} disabled={!ready} onPress={() => submit()} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function DraftSteps({ draft, selected, busy, update, children }: {
  draft: PlanDraft; selected: Card[]; busy: boolean; update: (next: PlanDraft) => void;
  children: ReactNode;
}) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const edit = (index: number, change: 'up' | 'down' | 'remove') => {
    const steps = [...draft.steps];
    const [step] = steps.splice(index, 1);
    if (change !== 'remove') steps.splice(index + (change === 'up' ? -1 : 1), 0, step);
    update({ ...draft, steps });
  };
  return (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
      <Text style={draft.mode === 'mock' ? s.mock : s.hint}>
        {draft.mode === 'mock' ? 'Mock draft · Revisions only rename the plan. No AI is used.'
          : 'AI revisions use your current edits and the same selected videos.'}
      </Text>
      {children}
      <Text style={s.label}>Plan name</Text>
      <TextInput accessibilityLabel="Plan name" style={s.input} value={draft.title} editable={!busy} maxLength={80}
        onChangeText={title => update({ ...draft, title })} />
      {draft.steps.map((step, index) => {
        const card = selected.find(x => x.id === step.item_id)!;
        const entry = card.entries!.find(x => x.id === step.entry_id)!;
        const control = (icon: IconName, label: string, op: 'up' | 'down' | 'remove', disabled = false) => (
          <Pressable accessibilityRole="button" accessibilityLabel={label + ' step ' + (index + 1)}
            style={s.control} disabled={busy || disabled} onPress={() => edit(index, op)}>
            <Ionicons name={icon} size={19} color={disabled ? c.line : op === 'remove' ? c.bad : c.sub} />
          </Pressable>
        );
        return (
          <View key={JSON.stringify([card.id, entry.id])} style={s.step}>
            <View style={s.row}>
              <Text style={[s.label, { flex: 1 }]}>Step {index + 1}</Text>
              {control('arrow-up', 'Move up', 'up', index === 0)}
              {control('arrow-down', 'Move down', 'down', index === draft.steps.length - 1)}
              {control('trash-outline', 'Remove', 'remove')}
            </View>
            <GrowingInput editable={!busy} style={s.input} value={step.action} accessibilityLabel={'Action ' + (index + 1)}
              onChangeText={action => update({ ...draft, steps: draft.steps.map((x, i) => i === index ? { ...x, action } : x) })} />
            <View style={s.row}>
              <Preview path={previewOf(card, entry)} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{entry.name}</Text>
                <Text style={s.hint}>{[entry.t, videoTitle(card)].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = (c: Palette) => ({
  page: { flex: 1, width: '100%' as const, maxWidth: 560, alignSelf: 'center' as const, paddingHorizontal: 16 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, minHeight: 44 },
  revision: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
    flexWrap: 'wrap' as const, gap: 8 },
  reviseButton: { flexDirection: 'row' as const, alignItems: 'center' as const, backgroundColor: c.accentSoft,
    borderRadius: 12, paddingHorizontal: 10, minHeight: 44, gap: 6 },
  heading: { ...font.title, color: c.text, flex: 1, paddingVertical: 15 },
  label: { ...font.headline, color: c.text },
  name: { ...font.callout, fontWeight: '600' as const, color: c.text },
  hint: { ...font.sub, color: c.sub },
  mock: { ...font.callout, color: c.warn, backgroundColor: c.warnSoft, padding: 10, borderRadius: 10 },
  selected: { ...font.sub, color: c.accent, backgroundColor: c.accentSoft, padding: 10, borderRadius: 10 },
  link: { ...font.callout, color: c.accent, fontWeight: '600' as const, paddingVertical: 6 },
  input: { ...font.body, color: c.text, backgroundColor: c.card, borderWidth: 1, borderColor: c.line,
    borderRadius: 12, padding: 11, textAlignVertical: 'top' as const },
  video: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 12,
    borderBottomWidth: 1, borderColor: c.line },
  step: { gap: 8, borderTopWidth: 1, borderColor: c.line, paddingVertical: 6 },
  control: { width: 44, height: 44, alignItems: 'center' as const, justifyContent: 'center' as const },
  footer: { borderTopWidth: 1, borderColor: c.line, paddingVertical: 10 },
  error: { ...font.sub, color: c.bad, marginBottom: 4 },
});
