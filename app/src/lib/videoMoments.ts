import type { Card, Frame } from './api';

export type VideoMoment = {
  proof: string; time: string; seconds: number; text: string; frame?: Frame;
};

/** Keep each source independently addressable, even after filtering or sorting. */
export function videoMoments(card: Card): VideoMoment[] {
  if (card.depth === 'caption' || card.title_only) return [];
  const rows: VideoMoment[] = [];
  card.key_points.forEach((point, index) => {
    if (point.t && point.start_s != null && point.text.trim()) {
      rows.push({ proof: 'p' + index, time: point.t, seconds: point.start_s, text: point.text });
    }
  });
  card.frames.forEach((frame, index) => {
    if (frame.t) rows.push({ proof: 'f' + index, time: frame.t, seconds: frame.start_s,
      text: frame.caption || 'Frame at ' + frame.t, frame });
  });
  return rows.sort((a, b) => a.seconds - b.seconds);
}

export function filterMoments(rows: VideoMoment[], query: string) {
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/);
  return rows.filter(row => {
    const value = (row.time + ' ' + row.text).normalize('NFKC').toLowerCase();
    return terms.every(term => value.includes(term));
  });
}

export function sourceChanged(card: Card, version?: string, guide?: string) {
  if (guide === '1') return !card.guide || (!!version && version !== card.guide.version);
  return !!version && version !== card.source_version;
}
