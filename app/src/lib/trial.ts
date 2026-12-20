import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSettings } from './api';
import { addEvent, type Diary, type Source, type TrialEvent } from './trialState';

async function key() {
  const { url, userId } = await getSettings();
  if (!url || !userId) throw new Error('No library');
  return 'saveful.trial.v1:' + JSON.stringify([url.replace(/\/+$/, ''), userId]);
}

let pending = Promise.resolve();
function update(change: (diary: Diary) => Diary | null) {
  const scope = key();
  const task = pending.then(async () => {
    const id = await scope;
    const raw = await AsyncStorage.getItem(id);
    const data: Diary = raw ? JSON.parse(raw) : { enabled: false, days: [] };
    const next = change(data);
    if (await key() !== id) throw new Error('Library changed');
    if (!next) await AsyncStorage.removeItem(id);
    else if (next !== data) await AsyncStorage.setItem(id, JSON.stringify(next));
    return next ?? { enabled: false, days: [] };
  });
  pending = task.then(() => {}, () => {});
  return task;
}

export const readTrial = () => update(data => data);
export const setTrial = (enabled: boolean) => update(data => ({ ...data, enabled }));
export const clearTrial = () => update(() => null);

// A storage failure must never block saving a video or advancing a guide.
export function recordTrial(event: TrialEvent, card?: Source) {
  return update(data => addEvent(data, event, card)).catch(() => undefined);
}
