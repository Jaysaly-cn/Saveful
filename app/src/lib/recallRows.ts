import type { Card } from './api';
import { unifiedRows, type UnifiedRow } from './entryRows';
import type { Order } from './libraryOrder';
import type { SavedEntry } from './savedEntries';

export function personalMatches(cards: Card[], entries: SavedEntry[], query: string, order: Order,
  collection?: string, terms?: string[]) {
  if (!query.trim() || !entries.length) return [];
  return unifiedRows(cards, entries, { order, query, collection, terms, savedOnly: true, personal: true });
}

// A personal use of an object, a frame pair or a parameter set is distinct from
// a video mentioning it at the same second. Deduplicate only an identical proof.
export function remainingMatches(videos: Card[], personal: UnifiedRow[]) {
  if (!personal.length) return videos;
  const marked = new Set(personal.flatMap(({ saved, card }) => {
    const source = saved?.source;
    if (!card || !source || source.study || source.guideVersion) return [];
    const target = source.proof ? ['proof', source.proof] : source.entryId ? ['entry', source.entryId] : null;
    return target ? [JSON.stringify([card.id, card.created_at, card.source_version, ...target])] : [];
  }));
  return videos.flatMap(card => {
    if (!card.matches?.length) return [card];
    const matches = card.matches.filter(hit => {
      if (!hit.proof && !hit.entry_id) return true;
      return !marked.has(JSON.stringify([card.id, card.created_at, card.source_version,
        ...(hit.proof ? ['proof', hit.proof] : ['entry', hit.entry_id])]));
    });
    return matches.length ? [{ ...card, matches }] : [];
  });
}
