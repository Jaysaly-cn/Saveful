import type { Card } from './api';
import type { Suggestion } from './suggestions';

type Action = 'compare' | 'plan';
type Source = Pick<Card, 'id' | 'created_at' | 'source_version'>;

// Keep source references out of shared URLs and history. Only a single live handoff is valid.
let pending: { key: string; scope: string; action: Action; sources: Source[]; expires: number } | undefined;

export function prepareSuggestion(scope: string, action: Action, cards: Card[]) {
  const key = 'idea-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const sources = cards.map(({ id, created_at, source_version }) => ({ id, created_at, source_version }));
  pending = { key, scope, action, sources, expires: Date.now() + 120000 };
  return key;
}

export function takeSuggestion(key: string, scope: string, action: string, cards: Card[]): Card[] | undefined {
  if (!pending || pending.key !== key) return;
  const request = pending;
  pending = undefined;
  if (request.scope !== scope || request.action !== action || request.expires < Date.now()) return;
  const selected: Card[] = [];
  for (const ref of request.sources) {
    const card = cards.find(x => x.id === ref.id && x.created_at === ref.created_at
      && x.source_version && x.source_version === ref.source_version);
    if (!card || card.status !== 'done' || card.depth !== 'full' || card.title_only || selected.includes(card)
      || (action === 'plan' && !card.entries?.length)) return;
    selected.push(card);
  }
  return selected.length >= 2 && selected.length <= 6 ? selected : undefined;
}

export function visibleIdeas(ranked: Suggestion[], prefs: {
  enabled: boolean; hidden: Record<string, number>; muted: string[];
}, excluded: number[], now: number) {
  if (!prefs.enabled) return [];
  const allowed = ranked.filter(idea => !(prefs.hidden[idea.id] > now) && !prefs.muted.includes(idea.kind)
    && !idea.cards.some(c => excluded.includes(c.id)));
  // Offer different actions before repeating another topic of the same kind.
  const seen = new Set<string>();
  return allowed.filter(idea => {
    if (seen.has(idea.kind)) return false;
    seen.add(idea.kind);
    return true;
  });
}
