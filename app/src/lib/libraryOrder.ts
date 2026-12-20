import type { Card, Entry } from './api';

export type Order = 'auto' | 'newest' | 'oldest' | 'name' | 'long' | 'short' | 'kind' | 'time';
type Value = { card: Card; entry?: Entry };

export function sortSaves<T extends Value>(values: T[], order: Order, searching: boolean) {
  if (order === 'auto' && searching) return values;
  const name = (row: Value) => row.entry?.name || row.card.title;
  const date = (row: Value) => Date.parse(row.card.created_at) || 0;
  const missingLast = (a?: number | null, b?: number | null, descending = false) =>
    a == null ? (b == null ? 0 : 1) : b == null ? -1 : descending ? b - a : a - b;
  return [...values].sort((a, b) => {
    const newest = date(b) - date(a) || b.card.id - a.card.id;
    switch (order) {
      case 'oldest': return -newest;
      case 'name': return name(a).localeCompare(name(b), undefined, { numeric: true }) || newest;
      case 'kind': return (a.entry?.kind ?? '').localeCompare(b.entry?.kind ?? '') || name(a).localeCompare(name(b));
      case 'time': return missingLast(a.entry?.start_s, b.entry?.start_s) || newest;
      case 'long': case 'short': return missingLast(a.card.video.duration, b.card.video.duration, order === 'long') || newest;
      default: return newest;
    }
  });
}
