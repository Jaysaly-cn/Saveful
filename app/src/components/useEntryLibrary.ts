import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, Card } from '../lib/api';
import { unifiedRows, UnifiedRow } from '../lib/entryRows';
import type { Order } from '../lib/libraryOrder';
import { entryItem, resolvePlanSource } from '../lib/planSources';
import { brief, EntryType } from '../lib/savedEntries';
import { savedScope, useSavedEntries } from '../lib/savedStorage';
import type { Filter } from './LibraryData';
import type { Action } from './StudyFlow';

export function useEntryLibrary(active: boolean, items: Card[] | null, filter: Filter, query: string, order: Order) {
  const { entries, scope, error } = useSavedEntries();
  const [editing, edit] = useState<UnifiedRow>();
  const [flow, start] = useState<{ card: Card; action: Action }>();
  const [notice, notify] = useState('');
  const [savedOnly, setSavedOnly] = useState(false);
  const [kind, setKind] = useState<EntryType>();
  const [expanded, setExpanded] = useState<{ query: string; terms: string[] }>();
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const collection = filter.kind === 'collection' ? filter.name : undefined;
  const terms = active && expanded?.query === query ? expanded.terms : undefined;

  // Invalidate pending work when leaving this search, including tab and folder changes.
  useEffect(() => () => {
    request.current++;
    setBusy(false);
    setExpanded(undefined);
    notify('');
  }, [active, query, filter]);
  useFocusEffect(useCallback(() => () => {
    request.current++;
    setBusy(false);
    edit(undefined);
    start(undefined);
  }, []));

  const rows = useMemo(() => {
    if (!active) return [];
    const available = items || [];
    const saved = filter.kind === 'guides' || filter.kind === 'review'
      ? entries?.filter(a => available.some(c => c.id === a.source.itemId && c.created_at === a.source.createdAt))
      : entries;
    return unifiedRows(available, saved || [], { query, order, savedOnly, kind, collection, terms });
  }, [active, items, filter.kind, entries, query, order, savedOnly, kind, collection, terms]);

  const copyable = rows.flatMap(row => row.saved && row.card ? [row.saved] : []);
  async function copy() {
    if (!copyable.length) return;
    try {
      const ok = await Clipboard.setStringAsync(brief(copyable, collection));
      const skipped = rows.filter(row => row.saved && !row.card).length;
      notify(!ok ? 'Clipboard unavailable.' : skipped ? `Brief copied. Skipped ${skipped} unavailable sources.`
        : 'Copied saved entries with notes and sources.');
    } catch { notify('Clipboard unavailable.'); }
  }

  async function deepSearch() {
    const seq = ++request.current;
    setBusy(true);
    try {
      const result = await api.recall({ q: query });
      if (scope === await savedScope() && seq === request.current) setExpanded({ query, terms: result.terms });
    } catch { if (seq === request.current) notify('Deep search unavailable. Showing local matches.'); }
    finally { if (seq === request.current) setBusy(false); }
  }

  const select = useCallback((saved: boolean, type?: EntryType) => {
    setSavedOnly(saved);
    setKind(type);
    notify('');
  }, []);

  function sourceOf(row: UnifiedRow) {
    return row.saved?.source || (row.card && row.entry ? entryItem(row.card, row.entry) : undefined);
  }

  async function open(row: UnifiedRow, plan = false) {
    const source = sourceOf(row);
    if (!source || !row.card) return;
    const seq = request.current;
    try {
      const card = await api.get(source.itemId);
      const resolved = resolvePlanSource(source, card);
      if (scope !== await savedScope() || seq !== request.current) return;
      if (!resolved) throw new Error();
      if (plan) {
        // Keep the original name for source checks. The plan keeps the title used at the time of adding.
        const item = row.saved ? { ...source, savedName: row.saved.name } : source;
        start({ card, action: { target: 'plan', item } });
      } else if (source.study) start({ card, action: { tool: source.study.kind, initial: source.study } });
      else router.push({ pathname: '/item/[id]', params: resolved.params });
    } catch { if (seq === request.current) notify('Source changed or unavailable. Refresh to review your saves.'); }
  }

  const editingSource = editing && sourceOf(editing);
  return { rows, entries, scope, error, savedOnly, kind, select, editing, editingSource, edit, open, flow, start, notice, notify,
    terms, busy, deepSearch, copy: (savedOnly || collection) && copyable.length ? copy : undefined };
}
