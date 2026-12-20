import type { PlanItem } from './plans';
import type { StudyPick } from './study';

export const entryLabels = {
  item: 'Item', knowledge: 'Knowledge', skill: 'Skill', inspiration: 'Inspiration', parameter: 'Parameter',
};
export type EntryType = keyof typeof entryLabels;
export type SavedEntry = {
  id: string; kind: EntryType; name: string; note: string; collections: string[];
  source: PlanItem; author: string; times: string[]; savedAt: number;
};

export function inferType(source: PlanItem): EntryType {
  switch (source.study?.kind || source.kind) {
    case 'settings': case 'parameter': return 'parameter';
    case 'objects': case 'place': case 'product': case 'author': case 'media': case 'item': return 'item';
    case 'workout': case 'recipe': case 'guide': case 'tip': case 'skill': return 'skill';
    case 'frames': case 'frame': case 'moment': case 'inspiration': return 'inspiration';
    default: return 'knowledge';
  }
}

// Collection names are atomic. Commas and other punctuation are valid within a name.
export function collectionNames(names: string[]) {
  const unique = new Map<string, string>();
  for (const value of names) {
    const trimmed = value.trim();
    if (trimmed && !unique.has(trimmed.toLowerCase())) unique.set(trimmed.toLowerCase(), trimmed);
  }
  return [...unique.values()];
}

type LegacyAsset = Omit<SavedEntry, 'kind' | 'collections' | 'savedAt'> & {
  kind: 'reference' | 'skill'; projects: string[];
};

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
};

export const savedKey = (scope: string) => 'saveful.entries.v1:' + scope;

export async function loadEntries(storage: Storage, scope: string, validStudy: (pick: StudyPick) => boolean) {
  const key = savedKey(scope);
  const current = await storage.getItem(key);
  // The saved array itself is the migration marker. Even [] means the last entry was intentionally removed.
  const raw = current ?? await storage.getItem('saveful.studio.v1:' + scope);
  if (raw === null) return [];
  const records = JSON.parse(raw);
  const strings = (xs: unknown) => Array.isArray(xs) && xs.every(v => typeof v === 'string');
  const ids = new Set<string>();
  if (!Array.isArray(records) || !records.every(row => {
    if (!row || !row.source || ids.has(row.id)) return false;
    ids.add(row.id);
    const s = row.source;
    return strings([row.id, row.name, row.note, row.author, s.createdAt, s.sourceVersion, s.name,
      s.title, s.kind, s.entryId]) && strings(row.times) && Number.isSafeInteger(s.itemId)
      && !!s.sourceVersion && (s.time === null || typeof s.time === 'string')
      && (s.study ? validStudy(s.study) : s.proof ? typeof s.proof === 'string' && /^[pfe]\d+$/.test(s.proof)
        : !!s.entryId || typeof s.guideVersion === 'string')
      && (current === null
        ? ['reference', 'skill'].includes(row.kind) && strings(row.projects)
        : Object.prototype.hasOwnProperty.call(entryLabels, row.kind) && strings(row.collections)
          && Number.isFinite(row.savedAt));
  })) throw new Error('Unreadable saved entries');
  if (current !== null) return records as SavedEntry[];

  // The old list was newest first, with no timestamps. Preserve that relative order
  // with sequence numbers instead of guessing the date from the source video.
  const entries: SavedEntry[] = records.map(({ kind, projects, ...asset }: LegacyAsset, index) => ({
    ...asset, kind: kind === 'skill' ? 'skill' : 'inspiration',
    collections: collectionNames(projects), savedAt: records.length - index,
  }));
  await storage.setItem(key, JSON.stringify(entries));
  return entries;
}

export function brief(entries: SavedEntry[], collection?: string) {
  return [collection || 'Saved entries', ...entries.map((entry, i) => [
    (i + 1) + '. ' + entry.name,
    entry.note && 'My notes · ' + entry.note,
    entry.source.study?.lines.map((x, j) => [entry.times[j], x.label].filter(Boolean).join(' · ')).join('\n')
      || (entry.name === entry.source.name ? '' : entry.source.name),
    ['Source', entry.author, entry.source.title, !entry.source.study && entry.source.time].filter(Boolean).join(' · '),
  ].filter(Boolean).join('\n'))].join('\n\n');
}
