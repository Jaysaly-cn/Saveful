import type { Card, ImportJob } from './api';

type SaveStatus = {
  kind: 'saved' | 'processing' | 'title' | 'caption' | 'timed' | 'notes' | 'failed';
  label: string;
  detail: string;
};

// Mirrors the server's rounded time labels. Zero is a valid position.
function hasTime({ t, start_s }: { t: string | null; start_s: number | null }) {
  if (!t || start_s == null || !Number.isFinite(start_s) || start_s < 0 ||
      !/^(?:\d+:)?[0-5]\d:[0-5]\d$/.test(t)) return false;
  const seconds = t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return Math.abs(seconds - start_s) <= 0.5;
}

/** A saved link or a completed analysis alone can't guarantee a usable moment. */
export function saveStatus(card: Card): SaveStatus {
  switch (card.status) {
    case 'imported':
      return { kind: 'saved', label: 'Saved', detail: 'Link saved. Choose Analyze to look for moments.' };
    case 'queued':
    case 'fetching':
    case 'analyzing':
      return { kind: 'processing', label: card.status === 'queued' ? 'Queued' : 'Analyzing',
        detail: 'Saved. You can leave while analysis runs.' };
    case 'failed':
      return { kind: 'failed', label: 'Analysis failed', detail: card.video.platform === 'upload'
        ? 'Analysis failed. Choose the video file again.' : 'Analysis failed. Retry or upload a video file.' };
  }
  if (card.title_only) return { kind: 'title', label: 'Title only', detail: 'Title only. Upload a video file to check the content.' };
  if (card.status === 'partial' || card.depth === 'caption') {
    return { kind: 'caption', label: 'Caption only', detail: 'Caption only. No video frames or timestamps available.' };
  }
  if (card.depth === 'full' && (
    card.key_points.some(p => p.text.trim() && hasTime(p)) ||
    card.frames.some(f => f.url && hasTime(f)) ||
    card.entries?.some(e => e.source === 'video' && e.name.trim() && hasTime(e))
  )) return { kind: 'timed', label: 'Moments', detail: 'Ready. You can now find specific moments in this video.' };
  return { kind: 'notes', label: 'No timestamps', detail: 'Analysis complete. No timestamps available.' };
}

// A cover can fall back to another image. A timed result must show only its own evidence.
// YouTube serves a public cover for every video id, even when the video itself could not be downloaded.
function youtubeCover(card: Card) {
  if (card.video.platform !== 'youtube' || !card.video.source_url) return null;
  const id = card.video.source_url.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1];
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

export function imageCandidates(card: Card, frame?: string | null, time?: string | null) {
  if (card.title_only || card.depth === 'caption' || card.status === 'partial') {
    return time ? [] : [card.video.thumbnail_url, youtubeCover(card)];
  }
  return time ? [frame] : [frame, card.frames[0]?.url, card.video.thumbnail_url, card.frames[1]?.url, youtubeCover(card)];
}

// Title lookups can remove duplicate short links after a batch has started.
export function importOutcome(job: ImportJob) {
  if (job.state === 'failed') return 'import_failed';
  if (job.state !== 'done') return;
  if (job.added > 0) return 'batch_saved';
  if (job.unsupported > 0) return 'import_failed';
}
