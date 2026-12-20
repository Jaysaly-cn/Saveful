import { SUGGESTION_TOPICS } from './suggestions';

export type Signal = 'save' | 'compare' | 'plan' | 'useful';
export type SuggestionKind = 'intent' | 'related' | 'rediscover';
export type Feedback = 'later' | 'dismiss' | 'mute' | 'undo' | 'useful';
type Interest = { topic: string; score: number; day: number; last: Signal };
export type PersonalData = {
  enabled: boolean; learning: boolean; pinned: string[]; learned: Interest[];
  hidden: Record<string, number>; muted: SuggestionKind[]; useful: string[];
};

const dayMs = 86400000;
const topics = new Set<string>(SUGGESTION_TOPICS);
const kinds = new Set(['intent', 'related', 'rediscover']);
const points = { save: 1, compare: 1.5, plan: 2, useful: 2 };
const validId = (id: string) => {
  const [kind, topic, hash, ...rest] = id.split(':');
  return !rest.length && kinds.has(kind) && topics.has(topic) && /^[a-f0-9]{8}$/.test(hash);
};

export function emptyPersonal(): PersonalData {
  return { enabled: true, learning: false, pinned: [], learned: [], hidden: {}, muted: [], useful: [] };
}

// Only the fixed topic vocabulary and opaque source fingerprints can enter memory.
// Avoid accumulating event logs, free text, titles, URLs, and identifiers of individual saves.
export function parsePersonal(raw: string | null, now = Date.now()): PersonalData {
  if (raw === null) return emptyPersonal();
  const data: PersonalData = JSON.parse(raw);
  if (typeof data.enabled !== 'boolean' || typeof data.learning !== 'boolean'
    || !Array.isArray(data.pinned) || !Array.isArray(data.learned)
    || !Array.isArray(data.muted) || !Array.isArray(data.useful)
    || !data.hidden || typeof data.hidden !== 'object' || Array.isArray(data.hidden)) {
    throw new Error('Invalid preferences');
  }
  const day = Math.floor(now / dayMs);
  return {
    enabled: data.enabled,
    learning: data.learning,
    pinned: [...new Set(data.pinned.filter(t => topics.has(t)))],
    learned: data.learned.filter(x => x && topics.has(x.topic) && Object.hasOwn(points, x.last)
      && Number.isFinite(x.score) && x.score > 0 && x.score <= 4 && Number.isInteger(x.day)
      && x.day <= day && x.day > day - 90)
      .map(({ topic, last, score, day }) => ({ topic, last, score, day })),
    hidden: Object.fromEntries(Object.entries(data.hidden)
      .filter(([id, until]) => validId(id) && Number.isFinite(until) && until > now)),
    muted: [...new Set(data.muted.filter(k => kinds.has(k)))],
    useful: data.useful.filter(id => typeof id === 'string' && validId(id)).slice(-100),
  };
}

function decayed(entry: Interest, now: number) {
  const days = Math.max(0, Math.floor(now / dayMs) - entry.day);
  return days >= 90 ? 0 : entry.score * Math.pow(0.5, days / 14);
}

export function personalView(data: PersonalData, now = Date.now()) {
  const weights: Record<string, number> = {};
  for (const x of data.learned) weights[x.topic] = decayed(x, now);
  for (const topic of data.pinned) weights[topic] = 5;
  return { ...data, weights };
}

export function learn(data: PersonalData, input: string[], action: Signal, now = Date.now()): PersonalData {
  if (!data.learning || !Object.hasOwn(points, action)) return data;
  const selected = [...new Set(input)].filter(t => topics.has(t) && !data.pinned.includes(t));
  if (!selected.length) return data;
  const learned = new Map(data.learned.map(x => [x.topic, x]));
  for (const topic of selected) {
    const prior = learned.get(topic);
    const score = Math.min(4, (prior ? decayed(prior, now) : 0) + points[action]);
    learned.set(topic, { topic, score, day: Math.floor(now / dayMs), last: action });
  }
  return { ...data, learned: [...learned.values()] };
}

export function rate(data: PersonalData, id: string, kind: SuggestionKind, action: Feedback, now = Date.now()): PersonalData {
  if (!validId(id) || !id.startsWith(kind + ':')) throw new Error('Invalid suggestion');
  const hidden = { ...data.hidden };
  switch (action) {
    case 'later':
    case 'dismiss':
      hidden[id] = now + (action === 'later' ? 1 : 30) * dayMs;
      return { ...data, hidden: Object.fromEntries(Object.entries(hidden).slice(-200)) };
    case 'mute':
      return { ...data, muted: [...new Set([...data.muted, kind])] };
    case 'undo':
      delete hidden[id];
      return { ...data, hidden, muted: data.muted.filter(k => k !== kind) };
    case 'useful':
      return data.useful.includes(id) ? data : { ...data, useful: [...data.useful, id].slice(-100) };
  }
}

export type Preference =
  | { type: 'enabled' | 'learning'; value: boolean }
  | { type: 'pin' | 'forget'; topic: string }
  | { type: 'unmute'; kind: SuggestionKind }
  | { type: 'clear' | 'resetFeedback' };

export function configure(data: PersonalData, option: Preference): PersonalData {
  switch (option.type) {
    case 'enabled':
    case 'learning':
      return { ...data, [option.type]: option.value };
    case 'forget':
    case 'pin': {
      if (!topics.has(option.topic)) throw new Error('Unknown topic');
      const pinned = data.pinned.filter(t => t !== option.topic);
      if (option.type === 'pin') pinned.push(option.topic);
      return { ...data, pinned, learned: data.learned.filter(x => x.topic !== option.topic) };
    }
    case 'unmute':
      return { ...data, muted: data.muted.filter(k => k !== option.kind) };
    case 'resetFeedback':
      return { ...data, muted: [], hidden: {}, useful: [] };
    case 'clear':
      return { ...emptyPersonal(), enabled: data.enabled };
  }
}
