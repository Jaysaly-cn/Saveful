import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { Card } from './api';
import { Action, guideKey, restoreGuide, revisionOf, updateGuide } from './guideState';
import { planScope } from './plans';
import { recordTrial } from './trial';

type Snapshot = { id: string; key: string; raw: string | null };
const listeners = new Set<(key: string, raw: string) => void>();

export function useGuideProgress(card: Card) {
  const { id: itemId, created_at } = card;
  const total = card.guide?.steps.length ?? 0;

  const [data, setData] = useState<Snapshot>();
  const [attempt, retry] = useState(0);
  const id = guideKey(revisionOf(card), card) + attempt;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!total) return;
    let active = true;
    let key: string;
    let updated = false;
    const receive = (changed: string, raw: string) => {
      if (key !== changed) return;
      updated = true;
      setData({ key, raw, id });
      setError('');
    };
    listeners.add(receive);
    setError('');
    void (async () => {
      key = guideKey(await planScope(), { id: itemId, created_at });
      const raw = await AsyncStorage.getItem(key);
      if (active && !updated) setData({ key, raw, id });
    })().catch(() => {
      if (active && !updated) setError('Could not load your progress on this device.');
    });
    return () => { active = false; listeners.delete(receive); setData(undefined); };
  }, [itemId, created_at, total, id]));

  const loaded = data?.id === id;
  let progress: ReturnType<typeof restoreGuide> | undefined;
  try {
    if (loaded) progress = restoreGuide(card, data.raw);
  } catch { /* Keep unreadable data untouched. */ }

  async function change(action: Action) {
    if (!loaded || !progress || writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      const next = updateGuide(card, data.raw, action);
      const raw = JSON.stringify(next);
      if (guideKey(await planScope(), card) !== data.key || await AsyncStorage.getItem(data.key) !== data.raw) {
        setError('Progress changed elsewhere. Reload to continue.');
        return;
      }
      await AsyncStorage.setItem(data.key, raw);
      listeners.forEach(listener => listener(data.key, raw));
      if (next.done.length > progress.state.done.length && guideKey(await planScope().catch(() => ''), card) === data.key) {
        void recordTrial('guide_step', card);
      }
    } catch {
      setError('This change failed. Your previous progress is safe. Please try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const done = progress?.state.done ?? [];
  return {
    total, completed: done.length, done, current: progress?.state.current ?? 0, prepared: progress?.state.prepared ?? [],
    ready: !!progress, stale: progress?.stale ?? false, busy, change, reload: () => retry(n => n + 1),
    error: loaded && !progress ? 'Could not read your saved progress.' : error,
  };
}
