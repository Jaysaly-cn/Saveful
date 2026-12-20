import type { Card, Entry } from './api';
import type { Order } from './libraryOrder';
import { collectionKey } from './mixedCollections';
import { entryItem, resolvePlanSource } from './planSources';
import { inferType } from './savedEntries';
import type { EntryType, SavedEntry } from './savedEntries';

export type UnifiedRow = {
  key: string; card?: Card; entry?: Entry; saved?: SavedEntry; kind: EntryType;
};
type Options = {
  query: string; order: Order; savedOnly: boolean; kind?: EntryType; collection?: string; terms?: string[]; personal?: boolean;
};

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();
const nameOf = (row: UnifiedRow) => row.saved?.name || row.entry?.name || '';
const timestamp = (row: UnifiedRow) => row.saved?.savedAt ?? (Date.parse(row.card?.created_at || '') || 0);

function seconds(row: UnifiedRow) {
  if (row.entry?.start_s != null) return row.entry.start_s;
  const time = row.saved?.source.time;
  return time ? time.split(':').reduce((n, part) => n * 60 + Number(part), 0) : undefined;
}

// A search in a saved snippet should not match unrelated text elsewhere in its video.
function relevance({ saved, entry, card, kind }: UnifiedRow, words: string[], terms: string[], personal?: boolean) {
  const source = saved?.source;
  const labels = normalize([saved?.name, saved?.note, entry?.name].join(' '));
  const specifics = normalize([
    labels, kind, saved?.collections.join(' '), saved?.times.join(' '), entry?.description,
    entry?.t, entry?.kind, ...Object.values(entry?.fields ?? {}), source?.name, source?.kind,
    ...(source?.study?.lines.flatMap(line => [line.label, line.original,
      source.study?.kind === 'frames' && card ? card.frames[Number(line.proof.slice(1))]?.caption : undefined,
    ]) ?? []),
  ].join(' '));
  const text = personal ? specifics : normalize([specifics, saved?.author, source?.title, card?.title, card?.video.title,
    card?.video.author].join(' '));
  if (words.every(word => labels.includes(word))) return 4;
  if (words.every(word => specifics.includes(word))) return 3;
  if (words.every(word => text.includes(word))) return 2;
  return terms.some(term => text.includes(term)) ? 1 : 0;
}

export function unifiedRows(cards: Card[], saved: SavedEntry[], opts: Options): UnifiedRow[] {
  const videos = new Map(cards.map(c => [c.id, c]));
  const marked = new Set<string>();
  const rows: UnifiedRow[] = [];
  const folder = collectionKey(opts.collection || '');
  for (const record of saved) {
    if (folder && !record.collections.some(name => collectionKey(name) === folder)) continue;
    const source = record.source;
    const candidate = videos.get(source.itemId);
    const resolved = source.sourceVersion ? resolvePlanSource(source, candidate) : undefined;
    const card = resolved ? candidate : undefined;
    const entry = source.moment ? undefined : resolved?.entry;
    // Suppress only the exact AI entry. Personal uses of the same frame remain independent.
    if (entry) marked.add(JSON.stringify([source.itemId, entry.id]));
    rows.push({ key: 'saved:' + record.id, kind: record.kind, card, entry, saved: record });
  }
  if (!opts.savedOnly && !folder) {
    for (const card of cards) {
      for (const entry of card.entries ?? []) {
        const identity = JSON.stringify([card.id, entry.id]);
        if (marked.has(identity)) continue;
        rows.push({ key: 'auto:' + identity, kind: inferType(entryItem(card, entry)), card, entry });
      }
    }
  }

  const words = normalize(opts.query).split(/\s+/).filter(Boolean);
  const terms = (opts.terms ?? []).map(normalize).filter(Boolean);
  const scores = new Map<UnifiedRow, number>();
  const matches = rows.filter(row => {
    if (opts.kind && row.kind !== opts.kind) return false;
    if (!words.length) return true;
    const score = relevance(row, words, terms, opts.personal);
    scores.set(row, score);
    return score > 0;
  });
  const byName = (a: UnifiedRow, b: UnifiedRow) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true });
  return matches.sort((a, b) => {
    const newest = timestamp(b) - timestamp(a) || (b.card?.id ?? 0) - (a.card?.id ?? 0);
    switch (opts.order) {
      case 'oldest': return -newest;
      case 'name': return byName(a, b) || newest;
      case 'kind': return a.kind.localeCompare(b.kind) || byName(a, b);
      case 'time': return (seconds(a) ?? Infinity) - (seconds(b) ?? Infinity) || newest;
      case 'auto': return (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || newest;
      default: return newest;
    }
  });
}
