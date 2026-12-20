import type { Card, Frame } from './api';
import type { StudyPick } from './study';

export type FrameChoice = { proof: string; frame: Frame; label: string; anchor: 0 | 1 | 2 };
export type FramePair = [FrameChoice, FrameChoice];

// Keep original frame indices. Filtering or sorting must never change a proof's target.
export function frameChoices(card: Card): FrameChoice[] {
  if (card.depth !== 'full' || card.title_only) return [];
  const duration = card.video.duration;
  const seen = new Set<string>();
  const rows: FrameChoice[] = [];
  card.frames.forEach((frame, index) => {
    if (!frame.url || seen.has(frame.url) || !frame.t || !Number.isFinite(frame.start_s)
      || frame.start_s < 0 || (duration != null && frame.start_s >= duration)) return;
    seen.add(frame.url);
    const entries = card.entries?.filter(e => e.source === 'video' && e.start_s === frame.start_s && e.t === frame.t);
    const name = entries?.length === 1 ? entries[0].name : undefined;
    const point = card.key_points.some(p => p.start_s === frame.start_s && p.t === frame.t);
    rows.push({
      proof: 'f' + index, frame, anchor: point ? 2 : name ? 1 : 0,
      label: name || frame.caption?.split(' — ')[0].trim() || 'Frame at ' + frame.t,
    });
  });
  return rows.sort((a, b) => a.frame.start_s - b.frame.start_s);
}

export function canStudyFrames(card: Card) {
  return frameChoices(card).length >= 2;
}

export function recommendFrames(card: Card) {
  if (card.status !== 'done' || card.guide || card.tool === 'compare'
    || card.key_points.length < 2 || card.key_points.length > 3) return false;
  const rows = frameChoices(card);
  if (rows.length < 2 || !rows.some(row => row.anchor)) return false;
  const subject = card.title + ' ' + card.summary;
  return card.type === 'workout'
    || /\b(?:choreography|dance|footwork|dribbling|fingerpicking|strumming|backstroke|transition)\b|舞蹈|舞步|运球|拨弦|转场/.test(subject.toLowerCase())
    || (card.type === 'recipe' && /\b(?:flip|flipping|pouring|plating|folding|tossing|kneading)\b|翻面|拉花|揉面|摆盘/i.test(subject));
}

export function choosePair(rows: FrameChoice[], initial?: StudyPick): FramePair | undefined {
  if (rows.length < 2) return;
  if (initial) {
    if (initial.kind !== 'frames' || initial.lines.length !== 2) return;
    const [a, b] = initial.lines.map(line => rows.find(row => row.proof === line.proof));
    return a && b && a !== b ? [a, b] : undefined;
  }
  const points = rows.filter(row => row.anchor === 2);
  const anchors = points.length >= 2 ? points : rows.filter(row => row.anchor);
  // With no exact pair, show the endpoints as frames only. Never borrow a nearby point's time.
  const pair = anchors.length >= 2 ? anchors : rows;
  return [pair[0], pair[pair.length - 1]];
}

export function replaceFrame(pair: FramePair, side: 0 | 1, row: FrameChoice): FramePair {
  if (pair.some(p => p.proof === row.proof || p.frame.url === row.frame.url)) return pair;
  return side === 0 ? [row, pair[1]] : [pair[0], row];
}

export function framePick([a, b]: FramePair): StudyPick {
  return {
    kind: 'frames', title: `Frame study · ${a.frame.t} & ${b.frame.t}`,
    lines: [a, b].map(({ proof, label }) => ({ proof, label })),
  };
}

// A draft lives only in this app session. Persistent Studio references are separate.
const drafts = new Map<string, [string, string]>();
function draftKey(scope: string, card: Card) {
  if (scope && card.source_version) return JSON.stringify([scope, card.id, card.created_at, card.source_version]);
}

export function rememberPair(scope: string, card: Card, pair: FramePair) {
  const key = draftKey(scope, card);
  if (!key) return;
  drafts.delete(key);
  drafts.set(key, [pair[0].proof, pair[1].proof]);
  if (drafts.size > 50) drafts.delete(drafts.keys().next().value!);
}

export function loadPair(scope: string, card: Card, rows: FrameChoice[], initial?: StudyPick) {
  if (initial) return choosePair(rows, initial);
  const key = draftKey(scope, card);
  const saved = key && drafts.get(key);
  if (saved) {
    const [a, b] = saved.map(proof => rows.find(row => row.proof === proof));
    if (a && b && a !== b) return [a, b] as FramePair;
  }
  return choosePair(rows);
}
