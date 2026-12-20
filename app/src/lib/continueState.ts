import type { Card } from './api';
import { guideKey, restoreGuide } from './guideState';
import { planKey, resolvePlanSource } from './planSources';
import type { Plan, PlanItem } from './plans';

// Keep the exact next item across reordering. Opening a source or renaming a
// plan never moves it ahead of a task where the user actually made progress.
export function checkedStep(items: PlanItem[], index: number) {
  const next = !items[index].done ? items[index]
    : items.find((item, i) => i > index && !item.done) ?? items.find(item => !item.done);
  return { at: Date.now(), next: next ? planKey(next) : null };
}

export function pendingStep(plan: Plan) {
  if (plan.progress) return plan.items.find(item => !item.done && planKey(item) === plan.progress?.next);
  // Older plans have no timestamp. Only a checked item proves they were started.
  if (!plan.items.some(item => item.done)) return;
  return plan.items.find(item => !item.done && planKey(item) === plan.lastOpened) ?? plan.items.find(item => !item.done);
}

type Resume = { title: string; step: number; at: number; hiddenKey: string } & (
  | { kind: 'plan'; id: string }
  | { kind: 'guide'; card: Card }
);

// The dismiss marker belongs to this user and task. It never touches saved progress.
const hidePlan = (scope: string, plan: Plan) => 'saveful.hidden.plan:' + JSON.stringify([scope, plan.id]);
const hideGuide = (key: string) => 'saveful.hidden.' + key;

export function continueKeys(scope: string, cards: Card[], plans: Plan[]) {
  const keys = plans.map(plan => hidePlan(scope, plan));
  for (const card of cards) {
    if (!card.guide?.steps.length) continue;
    const key = guideKey(scope, card);
    keys.push(key, hideGuide(key));
  }
  return keys;
}

export function latestTask(scope: string, cards: Card[], plans: Plan[], store: Map<string, string | null>) {
  let latest: Resume | undefined;
  const sources = new Map(cards.map(card => [card.id, card]));
  function consider(task: Resume) {
    if (!Number.isSafeInteger(task.at) || task.at < 0 || (latest && task.at <= latest.at)) return;
    const hidden = store.get(task.hiddenKey);
    if (hidden != null && Number(hidden) >= task.at) return;
    latest = task;
  }
  for (const card of cards) {
    const key = guideKey(scope, card);
    const raw = store.get(key);
    if (!raw || !card.guide?.version || !card.source_version || card.title_only
        || card.status !== 'done' || card.depth !== 'full') continue;
    try {
      const { state, stale } = restoreGuide(card, raw);
      if (stale || state.done.length === card.guide.steps.length || (!state.done.length && !state.prepared.length)) continue;
      const step = card.guide.steps[state.current];
      if (!card.key_points[step.point_index] || (step.frame_index != null && !card.frames[step.frame_index])) continue;
      consider({ kind: 'guide', card, title: card.title || card.video.title || 'Guide',
        step: state.current + 1, at: state.progressAt ?? 0, hiddenKey: hideGuide(key) });
    } catch { /* Leave unreadable progress intact and consider the remaining tasks. */ }
  }
  for (const plan of plans) {
    const item = pendingStep(plan);
    if (!item?.sourceVersion || !resolvePlanSource(item, sources.get(item.itemId))) continue;
    consider({ kind: 'plan', id: plan.id, title: plan.name, step: plan.items.indexOf(item) + 1,
      at: plan.progress?.at ?? 0, hiddenKey: hidePlan(scope, plan) });
  }
  return latest;
}
