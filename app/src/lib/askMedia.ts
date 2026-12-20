import { api, AskAsset, Card, isProcessing } from './api';
import { shareLink } from './shareLink';

export type MediaDraft = {
  photos: AskAsset[];
  photosOnly: boolean;
  link?: string;
  video?: AskAsset;
  audio?: AskAsset;
  imported?: Card;
};

export const emptyDraft: MediaDraft = { photos: [], photosOnly: false };

// A pasted URL is previewed before submission. Do not forward it, tracking parameters or all, to chat.
export function parseDraft(q: string, draft: MediaDraft, hasSaves: boolean) {
  const inline = shareLink(q);
  const url = draft.link !== undefined ? shareLink(draft.link) : inline;
  const video = !!(url || draft.video || draft.imported);
  const typed = inline ? q.replace(/https?:\/\/[^\s<>"“”‘’「」『』【】（）《》、，。！？；：…\u200b-\u200f\ufeff]+/i, '')
    .replace(/^[\s「」『』【】()（）《》、，。！？；：…,.!?:;"'`]+|[\s「」『』【】()（）《》、，。！？；：…,.!?:;"'`]+$/g, '').trim() : q.trim();
  const photo = draft.photos.length > 0;
  const photosOnly = photo && !video && (draft.photosOnly || !hasSaves);
  let error = '';
  const links = (q + '\n' + (draft.link ?? '')).match(/https?:\/\//gi)?.length ?? 0;
  if (links > 1 || (links && draft.video)) error = 'Use one video or link at a time.';
  else if ((links && !url) || (draft.link !== undefined && !url && draft.link.trim())) error = 'Paste a valid public video link.';
  const text = typed || (video ? (photo ? 'How do these photos relate to the video?' : 'What are the highlights of this video?')
    : photo ? (photosOnly ? 'Describe these photos.' : 'What do these photos show? Find matching moments in my saves.') : '');
  return { inline, url, video, photosOnly, photo, text, typed, error,
    ready: !!text && !error && (hasSaves || photo || video) && (draft.link === undefined || !!url) };
}

// Keep a single upload for this attachment if the user stops waiting before the server responds.
const uploads = new WeakMap<AskAsset, Promise<Card>>();

function uploadOnce(file: AskAsset) {
  let request = uploads.get(file);
  if (!request) {
    request = api.uploadFile(file).catch(error => { uploads.delete(file); throw error; });
    uploads.set(file, request);
  }
  return request;
}

// Each job belongs to this conversation. Retrying a stalled poll must not upload the file again.
export async function prepareVideo(draft: MediaDraft, url: string | undefined, cards: Card[],
  active: () => boolean, progress: (label: string, card?: Card) => void, sameLibrary: () => Promise<boolean>) {
  const existing = url ? cards.find(c => c.video.source_url === url && c.status === 'done') : undefined;
  let card = draft.imported ?? (existing ? { ...existing, receipt: 'reused' as const } : undefined);
  if (!card) {
    progress(draft.video ? 'Uploading your video…' : 'Saving your link…');
    card = draft.video ? await uploadOnce(draft.video) : await api.saveLink(url!);
  } else if (card.status === 'failed' && url) {
    progress('Retrying this link…');
    card = await api.retry(card.id);
  } else if (draft.imported) {
    const updated = await api.get(card.id);
    if (updated.created_at !== card.created_at) throw new Error('This video changed. Choose a new source.');
    card = { ...updated, receipt: 'reused' };
  }
  const end = Date.now() + 240000;
  while (active() && isProcessing(card.status)) {
    const label = card.status === 'analyzing' ? 'Finding moments in your video…'
      : card.status === 'fetching' ? 'Reading your video…' : 'Waiting for your video…';
    progress((card.receipt === 'reused' ? 'Already saved · ' : card.receipt === 'resumed' ? 'Retrying · ' : 'Added · ') + label, card);
    if (Date.now() > end) throw new Error('Still processing in your library. Send again to check progress.');
    await new Promise(resolve => setTimeout(resolve, 1600));
    if (!active() || !await sameLibrary()) return;
    const updated = await api.get(card.id);
    if (updated.created_at !== card.created_at) throw new Error('This video changed. Choose a new source.');
    card = { ...updated, receipt: card.receipt };
  }
  if (!active()) return;
  progress('Checking the source…', card);
  if (card.status === 'failed') throw new Error(url
    ? 'Could not read this link. Send again to retry, or use a file.'
    : 'Could not process this video. Choose a different file.');
  if (card.title_only) throw new Error('Only the title and link are available. Use a file to ask about the video.');
  return card;
}
