import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { planScope } from './plans';
import { configure, emptyPersonal, learn, parsePersonal, personalView, rate,
  type Feedback, type PersonalData, type Preference, type Signal, type SuggestionKind } from './personalState';

type Snapshot = { scope: string; state: ReturnType<typeof personalView> };
const key = (scope: string) => 'saveful.personal.v1:' + scope;
const listeners = new Set<(result: Snapshot) => void>();
let pending = Promise.resolve();

// Read the latest state inside the queue so a quick pause or reset also gates pending learning.
function transact(scope: string, change?: (data: PersonalData) => PersonalData, recover = false) {
  const task = pending.then(async () => {
    const check = async () => {
      if (!scope || scope !== await planScope()) throw new Error('Library changed');
    };
    await check();
    const old = recover ? emptyPersonal() : parsePersonal(await AsyncStorage.getItem(key(scope)));
    const next = change ? change(old) : old;
    await check();
    if (recover || next !== old) {
      await AsyncStorage.setItem(key(scope), JSON.stringify(next));
      await check();
    }
    const snapshot = { scope, state: personalView(next) };
    if (recover || next !== old) listeners.forEach(receive => receive(snapshot));
    return snapshot;
  });
  pending = task.then(() => {}, () => {});
  return task;
}

export async function learnPreference(scope: string, topics: string[], action: Signal): Promise<void> {
  if (!topics.length) return;
  await transact(scope, data => learn(data, topics, action)).catch(() => {
    // A failed local preference write must never block saving, comparing or planning.
  });
}

export function usePersonalMemory() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failedScope, setFailedScope] = useState<string>();
  const retry = useRef<() => void>(undefined);
  useFocusEffect(useCallback(() => {
    let active = true;
    let account = '';
    const receive = (next: Snapshot) => {
      if (active && next.scope === account) {
        setSnapshot(next);
        setFailedScope(undefined);
      }
    };
    listeners.add(receive);
    const load = () => {
      retry.current = undefined;
      setFailedScope(undefined);
      void planScope().then(scope => {
        account = scope;
        return transact(scope);
      }).then(receive).catch(() => {
        if (!active) return;
        retry.current = load;
        setFailedScope(account);
      });
    };
    load();
    return () => {
      active = false;
      retry.current = undefined;
      listeners.delete(receive);
      setSnapshot(undefined);
      setFailedScope(undefined);
    };
  }, []));
  const scope = snapshot?.scope;

  const feedback = useCallback(async (id: string, kind: SuggestionKind, action: Feedback) => {
    if (!scope) throw new Error('No library');
    await transact(scope, data => rate(data, id, kind, action));
  }, [scope]);

  async function update(option: Preference) {
    if (scope) await transact(scope, data => configure(data, option));
    else if (failedScope && option.type === 'clear') {
      // If a corrupt record can't be read, only an explicit reset may overwrite it.
      await transact(failedScope, data => ({ ...data, enabled: false }), true);
    } else throw new Error('No library');
  }
  return {
    scope, state: snapshot?.state, feedback, update,
    error: failedScope !== undefined, canReset: !!failedScope,
    reload: () => retry.current?.(),
  };
}
