import type { Card } from './api';

export type Progress = { revision: string; current: number; done: number[]; prepared: number[]; progressAt?: number };
export type Action = { type: 'jump' | 'prep'; index: number } | { type: 'confirm' } | { type: 'restart' };

// Use a stable key so a new analysis can flag the old record before replacing it.
export function guideKey(scope: string, card: Pick<Card, 'id' | 'created_at'>) {
  return 'saveful.guide.v1:' + JSON.stringify([scope, card.id, card.created_at]);
}

export function revisionOf(card: Card) {
  return JSON.stringify([card.source_version, card.guide?.version, card.guide?.steps.length]);
}

export function restoreGuide(card: Card, raw: string | null) {
  const revision = revisionOf(card);
  const initial: Progress = { revision, current: 0, done: [], prepared: [] };
  if (raw === null) return { state: initial, stale: false };
  const state: Progress = JSON.parse(raw);
  if (!state || typeof state.revision !== 'string') throw new Error('Unreadable guide progress');
  if (state.revision !== revision) return { state: initial, stale: true };
  const total = card.guide?.steps.length ?? 0;
  const valid = (index: number, length: number) => Number.isInteger(index) && index >= 0 && index < length;
  const indices = (list: number[], length: number) => Array.isArray(list)
    && list.every(i => valid(i, length)) && new Set(list).size === list.length;
  if (!valid(state.current, total) || !indices(state.done, total)
    || !indices(state.prepared, card.guide?.prep?.length ?? 0)) throw new Error('Invalid guide progress');
  return { state, stale: false };
}

export function updateGuide(card: Card, raw: string | null, action: Action): Progress {
  const { state, stale } = restoreGuide(card, raw);
  if (action.type === 'restart') return restoreGuide(card, null).state;
  if (stale) throw new Error('Review this guide before resuming');
  const { current, done, prepared } = state;
  const total = card.guide!.steps.length;
  if (action.type === 'confirm') {
    const checked = done.includes(current) ? done : [...done, current];
    // Browsing ahead never credits skipped steps. Wrap to the first unchecked step.
    const next = card.guide!.steps.findIndex((_, i) => i > current && !checked.includes(i));
    const first = card.guide!.steps.findIndex((_, i) => !checked.includes(i));
    return { ...state, done: checked, current: next >= 0 ? next : first >= 0 ? first : current,
      progressAt: checked === done ? state.progressAt : Date.now() };
  }
  const { index } = action;
  const length = action.type === 'jump' ? total : card.guide?.prep?.length ?? 0;
  if (!Number.isInteger(index) || index < 0 || index >= length) throw new Error('Invalid guide selection');
  if (action.type === 'jump') return { ...state, current: index };
  return { ...state, prepared: prepared.includes(index) ? prepared.filter(i => i !== index) : [...prepared, index],
    progressAt: Date.now() };
}
