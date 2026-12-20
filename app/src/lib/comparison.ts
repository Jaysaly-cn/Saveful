import type { Card, Entry } from './api';

export const subjectId = (entry: Entry) => entry.compare_id || entry.id;

export function subjects(card: Card) {
  return (card.entries ?? []).filter(e => subjectId(e) === e.id);
}

export function mentions(card: Card, entry: Entry) {
  return (card.entries ?? []).filter(e => subjectId(e) === subjectId(entry));
}

export function anchorSelection<T extends { card: Card; entry?: Entry }>(selection: T) {
  if (!selection.entry) return selection;
  const id = subjectId(selection.entry);
  const entry = selection.card.entries?.find(e => e.id === id);
  return entry ? { ...selection, entry } : selection;
}

export function subjectTarget(card: Card, entry: Entry): CompareTarget {
  const group = mentions(card, entry);
  const values = new Map<string, Set<string>>();
  for (const mention of group) {
    for (const [key, value] of Object.entries(mention.fields)) {
      if (!value || missing.test(value)) continue;
      const bucket = values.get(key) ?? new Set<string>();
      if (!Array.from(bucket).some(v => clean(v) === clean(value))) bucket.add(value);
      values.set(key, bucket);
    }
  }
  const fields = Object.fromEntries(Array.from(values, ([key, set]) => [key, [...set].join(' · ')]));
  return { card, entry: { ...entry, fields, description: [...new Set(group.map(e => e.description).filter(Boolean))].join(' ') } };
}

export type CompareTarget = { card: Card; entry: Entry };
export type FieldProof = { t: string; proof: string; text: string; value: string };
export type CompareCell = { value?: string; evidence: FieldProof[]; conflict: boolean };

const priority = ['price', 'cost', 'conditions', 'version', 'model', 'duration', 'sets_reps', 'target',
  'ingredients', 'city', 'address', 'brand', 'artist', 'author'];
const clean = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, ch => ch.toUpperCase());
const missing = /^(?:unknown|n\/a|none|null|not (?:mentioned|stated|specified|available|shown|provided)|未提及|未知|不详)$/i;

function videoKey(card: Card) {
  // A second save with different instructions may refer to the same underlying video.
  const video = card.video as Card['video'] & { id?: number };
  return video.source_url || (video.id != null ? 'video:' + video.id : 'save:' + card.id);
}

export function differentVideo(a: Card, b: Card) {
  return a.id !== b.id && videoKey(a) !== videoKey(b);
}

export function comparableKinds(cards: Card[]): ReadonlySet<string> {
  const first = new Map<string, Card>();
  const kinds = new Set<string>();
  for (const card of cards) {
    if (card.title_only || (card.status !== 'done' && card.status !== 'partial')) continue;
    for (const entry of card.entries ?? []) {
      const source = first.get(entry.kind);
      if (!source) first.set(entry.kind, card);
      else if (differentVideo(source, card)) kinds.add(entry.kind);
    }
  }
  return kinds;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
function matches(text: string, phrase: string) {
  if (!phrase) return false;
  const left = /^[a-z0-9]/.test(phrase) ? '(?:^|[^a-z0-9])' : '';
  const right = /[a-z0-9]$/.test(phrase) ? '(?![a-z0-9]|[.,][0-9])' : '';
  return new RegExp(left + escapeRegex(phrase) + right).test(text);
}

// A short model name inside a longer one is not a separate mention.
// Independent mentions of different subjects make a passage ambiguous.
export function namedEvidence(card: Card, entry: Entry, text: string) {
  const hits: { start: number; end: number; own: boolean }[] = [];
  for (const other of card.entries ?? []) {
    const own = subjectId(other) === subjectId(entry);
    for (const name of new Set([other.name, other.fields.original_name, other.fields.model])) {
      if (!name || name.length < 2) continue;
      const key = clean(name);
      const re = new RegExp((/^[a-z0-9]/.test(key) ? '(?:^|[^a-z0-9])' : '') + escapeRegex(key) +
        (/[a-z0-9]$/.test(key) ? '(?![a-z0-9])' : ''), 'g');
      for (const m of clean(text).matchAll(re)) {
        const end = m.index! + m[0].length;
        hits.push({ start: end - key.length, end, own });
      }
    }
  }
  const direct = hits.filter(h => !hits.some(x => x.start <= h.start && x.end >= h.end
    && (x.start < h.start || x.end > h.end)));
  return direct.some(h => h.own) && !direct.some(h => !h.own);
}

export function linkedPoints({ card, entry }: CompareTarget) {
  return card.key_points.flatMap((p, index) =>
    card.depth === 'full' && validTime(card, p.t, p.start_s)
    && (!entry.id || namedEvidence(card, entry, p.text) || card.entries?.length === 1)
      ? [{ text: p.text, t: p.t, proof: 'p' + index }] : []);
}

function validTime(card: Card, time: string | null, seconds: number | null): time is string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0 || !time ||
    !/^(?:\d+:)?\d{2}:[0-5]\d$/.test(time)) return false;
  if (card.video.duration && seconds >= card.video.duration) return false;
  return time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) === Math.round(seconds);
}

const money = /[$£€¥]\s*\d+(?:[.,]\d+)*/g;
const currency = (value: string) => value.split('(')[0].replace(/\s+|,(?=\d{3}\b)/g, '');

// An entry's time is its first appearance, never a fallback for a specific fact.
function cell({ card, entry }: CompareTarget, field: string, raw?: string): CompareCell {
  const value = raw?.trim();
  if (!value || missing.test(value)) return { evidence: [], conflict: false };
  const base = { value, evidence: [], conflict: false };
  if (card.depth !== 'full' || entry.source !== 'video' || !card.source_version) return base;
  const candidates: FieldProof[] = [];
  const needle = clean(value);
  const price = ['price', 'cost'].includes(field) && /^[$£€¥]\s*\d/.test(needle);
  const others = entry.id ? (card.entries ?? []).filter(other => other.id !== entry.id) : [];
  function inspect(text: string, time: string | null, seconds: number | null, proof: string) {
    if (!text || !validTime(card, time, seconds)) return;
    const description = clean(text);
    const named = !entry.id || namedEvidence(card, entry, text);
    if (!named && (others.length || !['visual', 'highlights'].includes(field))) return;
    if (price) {
      const amounts = description.match(money) ?? [];
      if (amounts.length !== 1 || !/(?:price|costs?|priced|starts? at|starting at|sells? for|售价|价格|定价)/.test(description)
          || /(?:discount|save|off\b|coupon|refund|shipping|deposit|fee\b|优惠|折扣|运费|押金)/.test(description)) return;
      if (needle.includes('(') && currency(amounts[0]) !== currency(needle)) return;
      candidates.push({ value: currency(amounts[0]), t: time, proof, text });
      return;
    }
    // Bare measurements need an explicit attribute next to them. A height
    // cannot establish a width even if the same number occurs elsewhere.
    if (/^\d/.test(needle)) {
      const attr = escapeRegex(clean(field.replace(/_/g, ' ')));
      const amount = escapeRegex(needle);
      const fact = new RegExp('(?:' + attr + '[: =]*(?:is |of )?' + amount + '(?![a-z0-9.,])|(?:^|[^.0-9])' +
        amount + '\\s+(?:in )?' + attr + '(?![a-z]))');
      if (!fact.test(description)) return;
    }
    if (/^(?:no|yes|true|false|有|无)$/i.test(needle)) return;
    if (matches(description, needle)) candidates.push({ t: time, proof, text, value: raw!.trim() });
  }
  card.key_points.forEach((p, i) => inspect(p.text, p.t, p.start_s, 'p' + i));
  card.frames.forEach((f, i) => inspect(f.caption, f.t, f.start_s, 'f' + i));
  const distinct = candidates.filter((hit, i) => candidates.findIndex(c => c.value === hit.value) === i);
  return { value, evidence: distinct, conflict: price && distinct.some(hit => hit.value !== currency(needle)) };
}

export function comparisonRows(left: CompareTarget, right: CompareTarget) {
  if ((!differentVideo(left.card, right.card) && left.entry.id === right.entry.id) || left.entry.kind !== right.entry.kind) return [];
  return matrixRows([left, right]);
}

export function videoColumn(card: Card): CompareTarget {
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(card.type_fields)) {
    if (typeof value === 'string' || typeof value === 'number') fields[key] = String(value);
    else if (Array.isArray(value) && value.length && value.every(x => typeof x === 'string')) fields[key] = value.join(', ');
  }
  fields.items = subjects(card).map(e => e.name).join(' · ');
  // Time-linked notes are displayed separately to avoid repeating long transcripts.
  return { card, entry: { id: '', kind: 'video', name: card.title, description: card.summary, fields,
    source: card.depth === 'full' ? 'video' : 'caption', t: null, start_s: null, frame_url: null, open_url: null } };
}

export function matrixRows(targets: CompareTarget[]) {
  const keys = [...new Set(targets.flatMap(x => Object.keys(x.entry.fields)))];
  const rank = (key: string) => priority.includes(key) ? priority.indexOf(key) : priority.length;
  const fields = keys.filter(k => !['original_name', 'visual'].includes(k)).sort((a, b) => rank(a) - rank(b));
  const rows = fields.filter(k => !['key_points', 'items'].includes(k)).map(key => ({ key, label: label(key), cells: targets.map(x => cell(x, key, x.entry.fields[key])) }));
  rows.push({ key: '_description', label: 'Highlights', cells: targets.map(x => cell(x, 'highlights', x.entry.description)) });
  for (const key of ['visual', 'items', 'key_points', 'original_name']) {
    rows.push({ key, label: label(key), cells: targets.map(x => cell(x, key, x.entry.fields[key])) });
  }
  return rows.filter(row => row.cells.some(c => c.value));
}
