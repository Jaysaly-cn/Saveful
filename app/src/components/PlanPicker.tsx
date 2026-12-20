import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { api, Card, Entry } from '../lib/api';
import { learnPreference } from '../lib/personalMemory';
import { topicsFor } from '../lib/suggestions';
import { addEntry, createPlan, hasEntry, Plan, PlanItem, usePlans } from '../lib/plans';
import { entryItem, resolvePlanSource } from '../lib/planSources';
import { font, useTheme } from '../lib/theme';
import { Preview } from './VideoFrames';
import { Button } from './ui';

type Props = { card: Card; entry: Entry; visible: boolean; onClose: () => void };

export function PlanPicker({ card, entry, visible, onClose }: Props) {
  if (!visible) return null;
  const item = entryItem(card, entry);
  return <Picker preview={resolvePlanSource(item, card)?.preview} item={item} onClose={onClose} />;
}

export function MomentPicker({ card, item, onClose, onSaved }: {
  card: Card; item: PlanItem; onClose: () => void; onSaved?: () => void;
}) {
  const source = resolvePlanSource(item, card);
  return <Picker preview={source?.preview} item={item} onClose={onClose} onSaved={onSaved}
    unavailable={!source} guideSteps={item.guideVersion ? card.guide?.steps.length : undefined} />;
}

export function NewPlan({ onClose }: { onClose: () => void }) {
  return <Picker onClose={onClose} />;
}

export function PlanProgress({ plan }: { plan: Plan }) {
  const { c } = useTheme();
  const done = plan.items.filter(i => i.done).length;
  const total = plan.items.length;
  return (
    <View style={{ marginTop: 5, gap: 7 }}>
      <Text style={{ ...font.sub, color: c.sub }}>
        {total ? `${done} of ${total} complete` : 'Add a guide, highlight or moment.'}
      </Text>
      {total > 0 && (
        <View style={{ height: 5, borderRadius: 3, backgroundColor: c.fill }}>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: c.accent, width: `${done / total * 100}%` }} />
        </View>
      )}
    </View>
  );
}

function Picker({ item, preview, onClose, guideSteps, unavailable, onSaved }: {
  onSaved?: () => void;
  item?: PlanItem; preview?: string | null; onClose: () => void; guideSteps?: number; unavailable?: boolean;
}) {
  const { c } = useTheme();
  const [name, setName] = useState('');
  const { plans, scope, error, busy: saving, change } = usePlans();
  const [checking, setChecking] = useState(false);
  const [issue, setIssue] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const busy = checking || saving || unavailable;
  const close = () => {
    active.current = false;
    onClose();
  };
  const changed = 'Source changed. Reopen the saved video to review it.';
  async function commit(edit: Parameters<typeof change>[0]) {
    if (busy) return;
    setIssue('');
    let source: Card | undefined;
    if (item) {
      setChecking(true);
      try {
        const fresh = await api.get(item.itemId);
        source = fresh;
        if (!resolvePlanSource(item, fresh)) {
          setIssue(changed);
          return;
        }
      } catch {
        setIssue('Could not verify the source. Check your library and try again.');
        return;
      } finally {
        setChecking(false);
      }
    }
    if (active.current && await change(edit) && active.current) {
      if (source && scope) void learnPreference(scope, topicsFor(source), 'plan').catch(() => {});
      onSaved?.();
      close();
    }
  }
  const duplicate = plans?.some(p => p.name.toLowerCase() === name.trim().toLowerCase());
  const canCreate = !!plans && !!name.trim() && !duplicate && !busy;
  const create = () => {
    if (canCreate) void commit(list => createPlan(list, name, item));
  };
  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, backgroundColor: c.scrim, justifyContent: 'center', padding: 16 }}>
        <View style={{ maxHeight: '90%', width: '100%', maxWidth: 480, alignSelf: 'center',
          borderRadius: 22, backgroundColor: c.raised, padding: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ ...font.headline, fontSize: 21, flex: 1, color: c.text }}>
              {item?.guideVersion ? 'Add guide to plan' : item?.moment ? 'Add moment to plan' : item ? 'Add to plan' : 'New plan'}
            </Text>
            <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close-outline" size={26} color={c.sub} />
            </Pressable>
          </View>
          {item && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 }}>
              <Preview path={preview} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={item.moment ? 4 : 2} style={{ ...font.headline, color: c.text }}>{item.savedName || item.name}</Text>
                <Text numberOfLines={1} style={{ ...font.sub, color: c.sub }}>
                  {guideSteps ? `1 plan item · ${guideSteps} steps` : [item.time, item.title].filter(Boolean).join(' · ')}
                </Text>
                {item.study?.kind === 'settings' && <Text style={{ ...font.caption, color: c.sub }}>
                  {item.study.lines.slice(1).map(l => l.label).join(' · ')}
                </Text>}
                {guideSteps ? <Text style={{ ...font.caption, color: c.sub }}>Check it off separately in your plan.</Text>
                  : !item.study && item.time && !preview && <Text style={{ ...font.caption, color: c.sub }}>Text only · No frame at this time</Text>}
              </View>
            </View>
          )}
          {(unavailable || issue || checking) && <Text accessibilityLiveRegion="polite"
            style={{ ...font.sub, color: checking ? c.sub : c.warn, marginTop: 10 }}>
            {checking ? 'Checking source…' : issue || changed}
          </Text>}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 12 }}>
            {item && plans?.map(plan => {
              const added = hasEntry(plan, item);
              return (
                <Pressable key={plan.id} accessibilityRole="button" disabled={added || busy} onPress={() => {
                  void commit(list => addEntry(list, plan.id, item));
                }} style={{ paddingVertical: 12, flexDirection: 'row', gap: 8, alignItems: 'center',
                  borderBottomWidth: 1, borderColor: c.line }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ ...font.body, fontWeight: '600', color: c.text }}>{plan.name}</Text>
                    <PlanProgress plan={plan} />
                  </View>
                  <Text style={{ ...font.callout, color: added ? c.sub : c.accent }}>{added ? 'Added ✓' : '+ Add'}</Text>
                </Pressable>
              );
            })}
            <Text style={{ ...font.sub, color: c.sub, marginTop: 16 }}>Private · Saved on this device</Text>
            <TextInput value={name} onChangeText={setName} placeholder="New plan name" maxLength={80}
              accessibilityLabel="New plan name" placeholderTextColor={c.sub} returnKeyType="done" onSubmitEditing={create}
              style={{ ...font.body, color: c.text, backgroundColor: c.fill, borderRadius: 12, padding: 12, marginTop: 12 }} />
            {(error || duplicate) && <Text style={{ ...font.sub, color: c.bad, marginTop: 8 }}>
              {error || 'A plan with this name already exists.'}
            </Text>}
            <Button title={item ? 'Create and add' : 'Create plan'} disabled={!canCreate} onPress={create} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
