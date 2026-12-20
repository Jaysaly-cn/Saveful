import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { api, type Card } from '../lib/api';
import type { Order } from '../lib/libraryOrder';
import { personalMatches } from '../lib/recallRows';
import type { SavedEntry } from '../lib/savedEntries';
import { savedScope } from '../lib/savedStorage';
import type { Filter } from './LibraryData';

// A note can match even if its video is absent from server search. Resolve
// sources once per search session, independently of the debounced query.
export function useRecall(active: boolean, entries: SavedEntry[] | undefined, scope: string | undefined,
  catalog: Card[] | undefined, cards: Card[] | null, filter: Filter, query: string, order: Order, terms?: string[]) {
  const [fallback, setSources] = useState<Card[]>();
  const sources = catalog ?? fallback;
  const enabled = active && !!entries?.length && !!query && !!scope;
  useFocusEffect(useCallback(() => {
    // Usually the unfiltered Library already provided these. A direct return
    // into an active search needs its own source lookup.
    if (!enabled || catalog) return;
    let live = true;
    const timer = setTimeout(() => {
      void api.list({ status: 'analyzed' }).then(async list => {
        if (scope === await savedScope() && live) setSources(list);
      }).catch(() => { if (live) setSources([]); });
    }, 280);
    return () => { live = false; clearTimeout(timer); setSources(undefined); };
  }, [enabled, scope, catalog]));
  return useMemo(() => {
    if (!enabled || !entries) return [];
    const map = new Map(sources?.map(card => [card.id, card]));
    for (const card of cards || []) map.set(card.id, card);
    const rows = personalMatches([...map.values()], entries, query, order,
      filter.kind === 'collection' ? filter.name : undefined, terms);
    return rows.filter(row => {
      if (!row.card && !sources) return false;
      if (filter.kind === 'guides') return !!row.card?.guide?.steps.length;
      if (filter.kind === 'review') return row.card?.collections.some(col => !col.confirmed);
      return true;
    });
  }, [cards, enabled, entries, filter, order, query, sources, terms]);
}
