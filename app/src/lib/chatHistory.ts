import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Selection } from '../components/AskScope';
import type { Answer, AskAsset } from './api';

export type Turn = { question: string; reply: Answer; photos: AskAsset[]; photosOnly: boolean;
  videoTitle?: string; scoped: boolean; expiredPhotos?: boolean };
export type Conversation = {
  id: string; updated: number; title: string; turns: Turn[];
  targets: { id: number; version?: string; created: string; entry?: string }[];
};

const key = (scope: string) => 'saveful.chats.v1:' + scope;
let pending = Promise.resolve();

async function read(scope: string): Promise<Conversation[]> {
  const raw = await AsyncStorage.getItem(key(scope));
  const records = JSON.parse(raw ?? '[]');
  if (!Array.isArray(records)) throw new Error('Invalid chat data');
  return records;
}

export async function chats(scope: string) {
  await pending;
  return read(scope);
}

function write(scope: string, update: (items: Conversation[]) => Conversation[]) {
  const task = pending.then(async () => {
    const items = update(await read(scope));
    await AsyncStorage.setItem(key(scope), JSON.stringify(items));
  });
  pending = task.catch(() => {});
  return task;
}

export function rememberChat(scope: string, id: string, selection: Selection[], turns: Turn[]) {
  const record: Conversation = {
    id, updated: Date.now(), title: turns[0].question.slice(0, 130),
    targets: selection.map(({ card, entry }) => ({
      id: card.id, version: card.source_version, created: card.created_at, entry: entry?.id,
    })),
    turns: turns.slice(-24).map(({ question, reply, scoped, photosOnly, photos, expiredPhotos, videoTitle }) => ({
      question, reply, scoped, photosOnly, videoTitle, photos: [], expiredPhotos: expiredPhotos || photos.length > 0,
    })),
  };
  return write(scope, list => [record, ...list.filter(x => x.id !== id)].slice(0, 40));
}

export function removeChat(scope: string, id: string) {
  return write(scope, list => list.filter(x => x.id !== id));
}
