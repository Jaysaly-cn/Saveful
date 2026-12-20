import type { Collection } from './api';
import type { SavedEntry } from './savedEntries';

export type MixedCollection = { name: string; id?: number; videos: number; entries: number };
export const collectionKey = (name: string) => name.trim().toLowerCase();

// A saved entry is independently filed. It never implies membership of its source video.
export function mixedCollections(cols: Collection[], saved: SavedEntry[]): MixedCollection[] {
  const groups = new Map<string, MixedCollection>();
  for (const col of cols) {
    const key = collectionKey(col.name);
    if (key && !groups.has(key)) groups.set(key, { id: col.id, name: col.name.trim(), videos: col.count, entries: 0 });
  }
  for (const entry of saved) {
    const seen = new Set<string>();
    for (const name of entry.collections) {
      const key = collectionKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const group = groups.get(key) ?? { name: name.trim(), videos: 0, entries: 0 };
      group.entries++;
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

// A device-only collection can acquire its first video while the Library is out of focus.
export function videoCollectionId(name: string, cols: Collection[]) {
  const key = collectionKey(name);
  return cols.find(col => collectionKey(col.name) === key)?.id;
}

// Keep server spelling when the user types a case variant. Never split names at commas.
export function videoFolderNames(names: string[], groups: MixedCollection[]) {
  const canonical = new Map(groups.map(group => [collectionKey(group.name), group.name]));
  const selected = new Map<string, string>();
  for (const name of names) {
    const key = collectionKey(name);
    if (key && !selected.has(key)) selected.set(key, canonical.get(key) ?? name.trim());
  }
  return [...selected.values()];
}

export function collectionCounts({ videos, entries }: MixedCollection) {
  return `${videos} ${videos === 1 ? 'video' : 'videos'} · ${entries} ${entries === 1 ? 'entry' : 'entries'}`;
}
