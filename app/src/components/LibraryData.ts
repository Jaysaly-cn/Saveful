import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, Card, Collection, isProcessing } from '../lib/api';
import { videoCollectionId } from '../lib/mixedCollections';
import { planScope } from '../lib/plans';

export type Filter = { kind: 'all' } | { kind: 'guides' } | { kind: 'review' } | { kind: 'collection'; name: string; id?: number };
type Expansion = { expanded: boolean; terms: string[] };

export function useLibraryData(query: string, filter: Filter) {
  const [items, setItems] = useState<Card[] | null>(null);
  const [cols, setCols] = useState<Collection[]>([]);
  const [catalog, setCatalog] = useState<Card[]>();
  const [error, setError] = useState(false);
  const [expansion, setExpansion] = useState<Expansion>();
  const [deepBusy, setDeepBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const previous = useRef<{ key: string; query: string; terms: string[] } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async (mode: 'local' | 'deep' | 'refresh' = 'local') => {
    clearTimeout(timer.current);
    const seq = ++request.current;
    const deep = mode === 'deep' && !!query;
    setDeepBusy(deep);
    setRefreshing(mode === 'refresh');
    setError(false);
    setExpansion(undefined);
    async function search(key: string, collection_id?: number) {
      // An absent collection_id means "all videos" to the API. Keep local-only folders empty.
      if (filter.kind === 'collection' && collection_id == null) return { cards: [], terms: [], expanded: false };
      // Imported videos not analyzed yet live in their own tab.
      const params = { status: 'analyzed', pending: filter.kind === 'review' || undefined, collection_id };
      if (deep) {
        try {
          return await api.recall({ ...params, q: query });
        } catch {
          if (seq !== request.current) return;
        }
      }
      // Reopening a result or changing a filter reuses the user-requested expansion locally.
      const last = previous.current;
      const terms = !deep && last?.key === key && last.query === query ? last.terms : [];
      const cards = await api.list({ ...params, q: [query, ...terms].join(' ') });
      return { cards, terms, expanded: terms.length > 0 };
    }
    try {
      const key = await planScope();
      if (seq !== request.current) return;
      const folders = api.collections();
      const requestCards = filter.kind === 'collection'
        ? folders.then(cols => seq === request.current ? search(key, videoCollectionId(filter.name, cols)) : undefined)
        : search(key);
      const [result, collections] = await Promise.all([requestCards, folders]);
      if (!result || key !== await planScope() || seq !== request.current) return;
      setItems(result.cards);
      if (!query && filter.kind === 'all') setCatalog(result.cards);
      setCols(collections);
      previous.current = result.expanded ? { key, query, terms: result.terms } : null;
      if (deep || result.expanded) setExpansion({ expanded: result.expanded, terms: result.terms });
    } catch {
      if (seq !== request.current) return;
      setCatalog(undefined);
      setError(true);
    } finally {
      if (seq === request.current) {
        setDeepBusy(false);
        setRefreshing(false);
      }
    }
  }, [filter, query]);

  useFocusEffect(useCallback(() => {
    setItems(null);
    setError(false);
    setExpansion(undefined);
    setDeepBusy(false);
    setRefreshing(false);
    if (query) timer.current = setTimeout(() => void load(), 280);
    else void load();
    return () => {
      clearTimeout(timer.current);
      request.current++;
    };
  }, [load, query]));

  useFocusEffect(useCallback(() => () => {
    setItems(null);
    setCols([]);
    setCatalog(undefined);
    setExpansion(undefined);
  }, []));

  useEffect(() => {
    if (error || deepBusy || refreshing || expansion || !items?.some(i => isProcessing(i.status))) return;
    const poll = setTimeout(() => void load(), 3000);
    return () => clearTimeout(poll);
  }, [items, load, expansion, deepBusy, refreshing, error]);

  return { items, catalog, cols, error, expansion, deepBusy, refreshing, load };
}
