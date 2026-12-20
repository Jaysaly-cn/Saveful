import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { api, Card } from '../lib/api';
import { selectPurpose, type IntentHint, type Purpose } from '../lib/intent';
import { planScope } from '../lib/plans';
import { readPurpose } from '../lib/purposeMemory';

type Context = Awaited<ReturnType<typeof readPurpose>>;

// Cache IDs only for this account and exact analysis. A different receipt has its own request.
const suggestions = new Map<string, IntentHint>();

// The parent keys this hook to the exact revision and receipt. Specific source links
// (Ask, Entries, Plans) always bypass suggestions and never request a new one.
export function usePurpose(card: Card, visit: string | undefined, resume: boolean, exact: boolean) {
  const [context, setContext] = useState<Context>();
  const [error, setError] = useState('');
  const [manual, setManual] = useState<Purpose>();
  const [hint, setHint] = useState<IntentHint>();
  const [writing, setWriting] = useState(false);
  const [locked, setLocked] = useState(false);
  useFocusEffect(useCallback(() => {
    if (exact) return;
    let active = true;
    void readPurpose(card, visit).then(value => {
      if (active) setContext(value);
    }).catch(() => { if (active) setError('Could not read preferences on this device.'); });
    return () => { active = false; };
  }, [card, exact, visit]));

  const allowed = useMemo(() => selectPurpose(card, {}).options, [card]);
  const valid = (s?: string | null) => allowed.find(k => k === s);
  const current = context?.request;
  const pinned = valid(context?.pinned);
  const text = exact ? '' : current ? current.text : card.instruction?.trim() || '';
  // An unavailable request still needs an honest explanation. Only defaults must be available.
  const preset = current ? current.preset : context?.original;
  const normal = !current && !exact;
  const result = useMemo(() => selectPurpose(card, {
    text, preset, manual, pinned: normal ? pinned : undefined, resume: normal && resume, hint,
  }), [card, text, preset, manual, normal, pinned, resume, hint]);
  const version = card.source_version;
  const scope = context?.scope;
  const cacheKey = context && JSON.stringify([context.pinKey, current ? visit : null]);
  const needsHint = !exact && !manual && !locked && !hint && !!text && text.length <= 1000 && result.needsHint;
  useEffect(() => {
    if (!needsHint || !scope || !version || !cacheKey || !allowed.length) return;
    let active = true;
    const cached = suggestions.get(cacheKey);
    const suggest = async () => {
      if (scope !== await planScope() || !active) return;
      const value = cached ?? await api.recommend(card.id, version, text, allowed);
      if (value.source_version !== version || scope !== await planScope() || !active) return;
      if (value.mode === 'ai') {
        suggestions.set(cacheKey, value);
        if (suggestions.size > 64) suggestions.delete(suggestions.keys().next().value!);
      }
      setHint(value);
    };
    const timer = setTimeout(() => {
      void suggest().catch(() => { /* Keep the local recommendation. */ });
    }, cached ? 0 : 250);
    return () => { active = false; clearTimeout(timer); };
  }, [needsHint, scope, version, card.id, text, allowed, cacheKey]);

  async function setDefault(purpose?: Purpose) {
    if (!context || !version || writing) return;
    setWriting(true);
    try {
      if (await planScope() !== context.scope) throw new Error('Account changed');
      if (purpose) await AsyncStorage.setItem(context.pinKey, purpose);
      else await AsyncStorage.removeItem(context.pinKey);
      setContext({ ...context, pinned: purpose || null });
      setError('');
    } catch { setError('Could not change the default. Please try again.'); }
    finally { setWriting(false); }
  }

  return { result, text, preset, manual, pinned, error, loading: !context && !exact && !error,
    temporary: !!current, ready: !!context && !writing,
    pin: setDefault, choose: setManual, lock: () => setLocked(true) };
}
