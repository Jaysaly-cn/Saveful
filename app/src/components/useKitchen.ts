import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { api, ApiError, Card, RecipeChecks } from '../lib/api';
import type { useGuideProgress } from '../lib/guideProgress';

export type Kitchen = ReturnType<typeof useKitchen>;

export function useKitchen(card: Card, progress: ReturnType<typeof useGuideProgress>) {
  const { id, recipe_version: version } = card;
  const [remote, setRemote] = useState<RecipeChecks>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const writing = useRef(false);
  const sync = useCallback(async (update?: { choices: string[]; checked: boolean }) => {
    if (!version || writing.current) return;
    const n = ++seq.current;
    writing.current = !!update;
    setSaving(!!update);
    try {
      const data = await api.kitchen(id, version, update);
      if (n === seq.current) { setRemote(data); setError(''); }
    } catch (e) {
      if (n !== seq.current) return;
      setError(e instanceof ApiError && [404, 409].includes(e.status)
        ? 'Recipe changed. Reopen this video.' : 'Could not sync. Tap to retry.');
    } finally {
      if (n === seq.current) { writing.current = false; setSaving(false); }
    }
  }, [id, version]);
  useFocusEffect(useCallback(() => {
    if (!version) return;
    void sync();
    const app = AppState.addEventListener('change', status => { if (status === 'active') void sync(); });
    return () => { ++seq.current; writing.current = false; app.remove(); setRemote(undefined); };
  }, [sync, version]));

  const checks = { ...remote };
  const guideKeys = card.guide?.prep?.map(label => {
    const i = card.recipes?.[0]?.prep.findIndex(p => p.text === label) ?? -1;
    return i >= 0 ? '0:prep:' + i : '';
  });
  // Keep existing on-device prep until the user explicitly changes it. Server "false" is intentional.
  if (progress.ready && !progress.stale) progress.prepared.forEach(i => {
    const key = guideKeys?.[i];
    if (key && checks[key] === undefined) checks[key] = true;
  });
  const change = (choices: string[], checked: boolean) => sync({ choices, checked });
  return { checks, guideKeys, change, saving, error, disabled: saving || !remote || !!error, refresh: () => sync() };
}
