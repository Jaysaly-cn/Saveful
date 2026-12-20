import type { Card, Comparison, Entry } from './api';

export type Review = { card: Card; entry?: Entry };
export type ReviewGroup = { key: string; name: string; indices: number[] };
export const reviewer = (r: Review) => r.card.video.author?.trim() || r.card.title;
export const identity = (r: Review) => r.entry?.review_key || r.card.id + '/' + (r.entry?.id ?? 'video');
export const sourceKey = (r: Review) => r.card.id + '/' + (r.entry?.id ?? 'video');

export function groupReviews(items: Review[]): ReviewGroup[] {
  const groups = new Map<string, ReviewGroup>();
  items.forEach((r, i) => {
    const key = identity(r);
    const group = groups.get(key) ?? { key, name: r.entry?.name || r.card.title, indices: [] as number[] };
    group.indices.push(i);
    groups.set(key, group);
  });
  return [...groups.values()];
}

export function withinLimits(items: Review[]) {
  return items.length <= 12 && groupReviews(items).length <= 6;
}

export function catalog(cards: Card[]) {
  const items: Review[] = [];
  const seen = new Set<string>();
  for (const card of cards) {
    for (const entry of card.entries ?? []) {
      if (entry.compare_id && entry.compare_id !== entry.id) continue;
      const key = (card.video.source_url || card.id) + '/' + (entry.review_key || entry.id);
      if (seen.has(key)) continue;
      items.push({ card, entry });
      seen.add(key);
    }
  }
  return groupReviews(items).map(group => ({ ...group, reviews: group.indices.map(i => items[i]) }))
    .sort((a, b) => b.indices.length - a.indices.length);
}

type Cell = Comparison['rows'][number]['cells'][number];
// Combine literal agreement only. Never normalize currencies, variants or test conditions.
function literal(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d)\s+(?=mah\b|gb\b|kg\b|hz\b|inches\b|mm\b)/g, '$1').replace(/\s+/g, ' ').trim();
}

export function statements(cells: Cell[], group: ReviewGroup) {
  const values = new Map<string, { value: string; indices: number[] }>();
  for (const i of group.indices) {
    const value = cells[i]?.value;
    if (!value) continue;
    const key = literal(value);
    const claim = values.get(key) ?? { value, indices: [] as number[] };
    claim.indices.push(i);
    values.set(key, claim);
  }
  return [...values.values()];
}
