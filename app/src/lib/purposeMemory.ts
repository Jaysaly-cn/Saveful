import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Card } from './api';
import type { Purpose } from './intent';
import { planScope } from './plans';

type Visit = { identity: string; text: string; preset?: Purpose };
// Temporary requests belong to one receipt. Never put them in URLs, shared analysis or analytics.
const visits = new Map<string, Visit>();
const key = (scope: string, card: Card) => JSON.stringify([scope, card.id, card.created_at]);
const presetKey = (id: string) => 'saveful.preset.v1:' + id;

export async function saveVisit(card: Card, scope: string, instruction?: string | null, preset?: Purpose) {
  if (await planScope() !== scope) throw new Error('Account changed');
  const text = instruction?.trim() || '';
  if (!text && !preset) return undefined;
  const identity = key(scope, card);
  const token = Date.now().toString(36) + Math.random().toString(36).slice(2);
  visits.set(token, { identity, text, preset });
  if (visits.size > 32) visits.delete(visits.keys().next().value!);
  // A storage failure should not turn an accepted save into a failed upload.
  if (preset && (!card.receipt || card.receipt === 'added')) {
    await AsyncStorage.setItem(presetKey(identity), preset).catch(() => {});
  }
  return token;
}

export async function readPurpose(card: Card, token?: string) {
  const scope = await planScope();
  const identity = key(scope, card);
  const current = token && visits.get(token);
  const request = current && current.identity === identity ? current : undefined;
  const pinKey = 'saveful.purpose.v1:' + JSON.stringify([identity, card.source_version]);
  const [original, pinned] = await Promise.all([presetKey(identity), pinKey].map(k => AsyncStorage.getItem(k)));
  if (await planScope() !== scope) throw new Error('Account changed');
  const supported: Purpose[] = ['objects', 'frames', 'settings', 'guide', 'compare', 'moments', 'frame', 'replay'];
  return { scope, pinKey, request, original: supported.find(k => k === original), pinned };
}
