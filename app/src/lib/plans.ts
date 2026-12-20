import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { Card, getSettings, PlanDraft } from './api';
import { checkedStep } from './continueState';
import type { StudyPick } from './study';
import { entryItem, planKey, resolvePlanSource, validStudy } from './planSources';
export { guideItem, proofItem } from './planSources';

export type PlanItem = {
  itemId: number; createdAt: string; entryId: string; name: string;
  study?: StudyPick;
  sourceVersion?: string; moment?: boolean; proof?: string; guideVersion?: string;
  kind: string; title: string; time: string | null; done: boolean; action?: string; savedName?: string;
};
export type Plan = { id: string; name: string; items: PlanItem[]; mode?: PlanDraft['mode']; lastOpened?: string;
  progress?: { at: number; next: string | null } };
type Edit = (list: Plan[]) => Plan[];

// A removed save can leave its numeric id available for another video.
export function resolvePlanEntry(item: PlanItem, card?: Card) {
  return resolvePlanSource(item, card)?.entry;
}

export const hasEntry = (plan: Plan, item: PlanItem) =>
  plan.items.some(i => planKey(i) === planKey(item)
    || (i.moment && item.moment && (!i.proof || !item.proof) && i.itemId === item.itemId
      && i.createdAt === item.createdAt && i.sourceVersion === item.sourceVersion
      && i.time === item.time && i.name === item.name && i.entryId === item.entryId)
    || (!i.sourceVersion && !i.moment && !item.moment && i.itemId === item.itemId
      && i.createdAt === item.createdAt && i.entryId === item.entryId && i.name === item.name && i.time === item.time));

export function createPlan(list: Plan[], input: string, item?: PlanItem): Plan[] {
  const name = input.trim();
  if (!name || list.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error('Invalid name');
  return [{ id: Date.now() + '-' + Math.random().toString(36).slice(2), name, items: item ? [item] : [] }, ...list];
}

export function canDraftFrom(card: Card) {
  return (card.status === 'done' || card.status === 'partial') && !!card.entries?.length;
}

// Resolve references only against the user's selection. Never use model-provided source metadata.
export function draftItems(draft: PlanDraft, selected: Card[]): PlanItem[] {
  if (!['ai', 'mock'].includes(draft.mode) || !Array.isArray(draft.steps) || draft.steps.length > 10
    || new Set(draft.steps.map(step => step.item_id)).size < 2) throw new Error('Invalid draft');
  const seen = new Set<string>();
  return draft.steps.map(step => {
    const card = selected.find(x => x.id === step.item_id);
    const entry = card?.entries?.find(x => x.id === step.entry_id);
    const key = JSON.stringify([step.item_id, step.entry_id]);
    if (!card || !entry || seen.has(key) || !step.action.trim()) throw new Error('Invalid step');
    seen.add(key);
    return { ...entryItem(card, entry), action: step.action.trim() };
  });
}

export function createDraftPlan(list: Plan[], draft: PlanDraft, selected: Card[], fresh: Card[]): Plan[] {
  const items = draftItems(draft, selected);
  for (const item of items) {
    const entry = resolvePlanEntry(item, fresh.find(card => card.id === item.itemId && canDraftFrom(card)));
    if (!entry || entry.t !== item.time || entry.name !== item.name) throw new Error('Source changed');
  }
  const [plan, ...rest] = createPlan(list, draft.title);
  return [{ ...plan, items, mode: draft.mode }, ...rest];
}

export function addEntry(list: Plan[], id: string, item: PlanItem): Plan[] {
  return list.map(p => p.id !== id || hasEntry(p, item) ? p : { ...p, items: [...p.items, item] });
}

export function editEntry(list: Plan[], id: string, item: PlanItem, action: 'toggle' | 'remove' | 'up' | 'down') {
  return list.map(plan => {
    if (plan.id !== id) return plan;
    const items = [...plan.items];
    const index = items.findIndex(i => planKey(i) === planKey(item));
    if (index === -1) return plan;
    if (action === 'remove') items.splice(index, 1);
    else if (action === 'toggle') items[index] = { ...items[index], done: !items[index].done };
    else {
      const target = index + (action === 'up' ? -1 : 1);
      if (!items[target]) return plan;
      [items[index], items[target]] = [items[target], items[index]];
    }
    const lastOpened = action === 'remove' && plan.lastOpened === planKey(item) ? undefined : plan.lastOpened;
    const progress = action === 'toggle' ? checkedStep(items, index)
      : action === 'remove' && plan.progress?.next === planKey(item) ? { at: plan.progress.at, next: null } : plan.progress;
    return { ...plan, items, lastOpened, progress };
  });
}

export function rememberStep(list: Plan[], id: string, item: PlanItem) {
  return list.map(plan => ({ ...plan, lastOpened: plan.id === id && hasEntry(plan, item) ? planKey(item) : undefined }));
}

export async function planScope() {
  const settings = await getSettings();
  if (!settings?.url || !settings.userId) throw new Error('Library unavailable');
  const { url, userId } = settings;
  return 'saveful.plans.v1:' + JSON.stringify([url.trim().replace(/\/+$/, ''), userId]);
}

async function read(scope: string): Promise<Plan[]> {
  const raw = await AsyncStorage.getItem(scope);
  if (raw === null) return [];
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || !list.every(p => p && typeof p.name === 'string' && typeof p.id === 'string'
    && Array.isArray(p.items) && p.items.every((i: PlanItem) => i && typeof i.itemId === 'number'
      && typeof i.createdAt === 'string' && typeof i.done === 'boolean'
      && typeof i.entryId === 'string' && typeof i.name === 'string' && typeof i.title === 'string'
      && (i.sourceVersion === undefined || typeof i.sourceVersion === 'string')
      && (i.study === undefined || (validStudy(i.study) && !!i.sourceVersion && !i.moment && !i.guideVersion))
      && (i.proof === undefined || (i.moment && typeof i.proof === 'string' && /^[pfe]\d+$/.test(i.proof)))
      && (i.guideVersion === undefined || (!i.moment && typeof i.guideVersion === 'string' && !!i.guideVersion))
      && (i.moment === undefined || typeof i.moment === 'boolean')
      && (i.savedName === undefined || typeof i.savedName === 'string')
      && (i.action === undefined || typeof i.action === 'string')
      && typeof i.kind === 'string' && (i.time === null || typeof i.time === 'string')))) {
    throw new Error('Invalid plan data');
  }
  return list;
}

// Serialize read-modify-write across pickers and the Library, including rapid taps.
let pending = Promise.resolve();
const listeners = new Set<(scope: string, plans: Plan[]) => void>();
function save(scope: string, edit: Edit) {
  const task = pending.then(async () => {
    const list = edit(await read(scope));
    if (scope !== await planScope()) throw new Error('Library changed');
    await AsyncStorage.setItem(scope, JSON.stringify(list));
    listeners.forEach(listener => listener(scope, list));
  });
  pending = task.catch(() => {});
  return task;
}

export function usePlans() {
  const [data, setData] = useState<{ scope: string; plans: Plan[] }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    let key: string;
    let updated = false;
    const receive = (scope: string, plans: Plan[]) => {
      if (scope !== key) return;
      updated = true;
      setData({ scope, plans });
      setError('');
    };
    listeners.add(receive);
    setError('');
    void (async () => {
      key = await planScope();
      const plans = await read(key);
      if (active && !updated) receive(key, plans);
    })().catch(() => { if (active) setError('Could not load plans on this device.'); });
    return () => { active = false; listeners.delete(receive); setData(undefined); };
  }, []));

  async function change(edit: Edit) {
    if (!data || busy) return false;
    setBusy(true);
    try {
      await save(data.scope, edit);
      return true;
    } catch {
      setError('Could not save changes. Reopen Plans and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { plans: data?.plans, scope: data?.scope, error, busy, change };
}
