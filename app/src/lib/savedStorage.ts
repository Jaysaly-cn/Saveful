import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { planKey, validStudy } from './planSources';
import { planScope } from './plans';
import { loadEntries, SavedEntry, savedKey } from './savedEntries';

export async function savedScope() {
  return savedKey(await planScope());
}

// Reads can migrate a legacy store. Serialize them with writes so two mounted views
// cannot publish a pre-migration snapshot over the user's intervening edits.
let pending = Promise.resolve();
function serial<T>(task: () => Promise<T>) {
  const next = pending.then(task);
  pending = next.then(() => {}, () => {});
  return next;
}
const subscribers = new Set<(scope: string, entries: SavedEntry[]) => void>();

export function useSavedEntries() {
  const [data, setData] = useState<{ scope: string; entries: SavedEntry[] }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => {
    let scope: string;
    let active = true;
    let updated = false;
    const receive = (id: string, entries: SavedEntry[]) => {
      if (scope !== id || !active) return;
      updated = true;
      setData({ scope, entries });
      setError('');
    };
    subscribers.add(receive);
    setError('');
    void serial(async () => {
      const account = await planScope();
      scope = savedKey(account);
      const entries = await loadEntries(AsyncStorage, account, validStudy);
      if (!updated && await savedScope() === scope) receive(scope, entries);
    }).catch(() => { if (active) setError('Could not load saved entries. Reopen the library to try again.'); });
    return () => { active = false; subscribers.delete(receive); setData(undefined); };
  }, []));

  async function update(entry: SavedEntry, remove = false) {
    if (!data || busy) return false;
    const { scope } = data;
    setBusy(true);
    try {
      await serial(async () => {
        const account = await planScope();
        if (savedKey(account) !== scope) throw new Error('Account changed');
        const entries = await loadEntries(AsyncStorage, account, validStudy);
        const previous = entries.find(e => e.id === entry.id);
        if (JSON.stringify(previous) !== JSON.stringify(data.entries.find(e => e.id === entry.id))) {
          throw new Error('Saved entry changed');
        }
        const others = entries.filter(e => e.id !== entry.id);
        if (!remove && others.some(e => e.kind === entry.kind && planKey(e.source) === planKey(entry.source))) {
          throw new Error('Duplicate entry');
        }
        const next = remove ? others : [entry, ...others];
        if (scope !== await savedScope()) throw new Error('Account changed');
        await AsyncStorage.setItem(scope, JSON.stringify(next));
        subscribers.forEach(receive => receive(scope, next));
      });
      return true;
    } catch {
      setError('Could not save. Reopen this entry and check your account or device storage.');
      return false;
    } finally { setBusy(false); }
  }
  return { entries: data?.entries, scope: data?.scope, busy, error, update };
}
