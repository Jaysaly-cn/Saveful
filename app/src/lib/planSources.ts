import type { Card, Citation, Entry } from './api';
import type { PlanItem } from './plans';
import type { StudyPick } from './study';

export function validStudy(pick: StudyPick) {
  return !!pick && ['frames', 'objects', 'settings'].includes(pick.kind)
    && typeof pick.title === 'string' && !!pick.title.trim()
    && Array.isArray(pick.lines) && pick.lines.length > 0
    && pick.lines.every(line => line && typeof line.label === 'string' && line.label.trim()
      && (line.original === undefined || typeof line.original === 'string')
      && typeof line.proof === 'string' && /^[pf](0|[1-9]\d*)$/.test(line.proof))
    && (pick.kind !== 'frames' || (pick.lines.length === 2 && pick.lines.every(x => x.proof[0] === 'f')
      && pick.lines[0].proof !== pick.lines[1].proof));
}

export function studyItem(card: Card, pick: StudyPick): PlanItem {
  const first = evidence(card, pick.lines[0]?.proof || '');
  return {
    itemId: card.id, createdAt: card.created_at, sourceVersion: card.source_version,
    title: card.title, name: pick.kind === 'objects' ? pick.lines.map(x => x.label).join(' · ') : pick.title,
    entryId: '', kind: pick.kind, study: pick, done: false, time: first?.t ?? null,
  };
}

// An entry can introduce a product at one second and support several different facts later.
export function planKey(item: PlanItem) {
  if (item.study) {
    const { kind, lines } = item.study;
    const keys = lines.map(line => JSON.stringify([line.proof, line.original || line.label]));
    return JSON.stringify([item.itemId, item.createdAt, item.sourceVersion, kind, kind === 'objects' ? keys.sort() : keys]);
  }
  // Preserve old keys for lastOpened. A single second can contain several distinct facts and frames.
  if (item.guideVersion || item.proof) {
    return JSON.stringify([item.itemId, item.createdAt, item.sourceVersion, item.guideVersion, item.proof, item.time]);
  }
  return JSON.stringify([item.itemId, item.createdAt, item.entryId, item.moment ? item.time : null, item.sourceVersion]);
}

export function entryItem(card: Card, entry: Entry): PlanItem {
  return {
    itemId: card.id, createdAt: card.created_at, sourceVersion: card.source_version,
    title: card.title || card.video.title || 'Untitled video', kind: entry.kind,
    entryId: entry.id, name: entry.name, time: entry.t, done: false,
  };
}

export function guideItem(card: Card): PlanItem {
  if (!card.guide?.version || !card.guide.steps.length || !card.source_version) throw new Error('Guide unavailable');
  const title = card.title || card.video.title || 'Untitled video';
  return {
    itemId: card.id, createdAt: card.created_at, sourceVersion: card.source_version, guideVersion: card.guide.version,
    kind: 'guide', title, name: title, entryId: '', time: null, done: false,
  };
}

function evidence(card: Card, proof: string) {
  if (!/^[pfe](0|[1-9]\d*)$/.test(proof)) return;
  const index = Number(proof.slice(1));
  if (proof[0] === 'f') {
    const frame = card.frames[index];
    if (frame?.url) return { t: frame.t, text: frame.caption || 'Frame at ' + frame.t, frame, start: frame.start_s };
  } else if (proof[0] === 'p') {
    const point = card.key_points[index];
    if (point) return { t: point.t, text: point.text, start: point.start_s };
  } else {
    const entity = card.entities[index];
    if (entity) return { t: entity.t, text: entity.name };
  }
}

export function proofItem(card: Card, proof: string): PlanItem | null {
  const source = evidence(card, proof);
  if (!source?.t || !source.text || source.start == null || !Number.isFinite(source.start) || source.start < 0
    || (card.video.duration != null && source.start >= card.video.duration)) return null;
  // Frame times can be fractional. Keep their exact index and the server's formatted label.
  const seconds = source.t.split(':').reduce((n, part) => 60 * n + Number(part), 0);
  if (!Number.isFinite(seconds) || Math.abs(seconds - source.start) > 0.5) return null;
  const item: PlanItem = {
    moment: true, proof, itemId: card.id, createdAt: card.created_at, sourceVersion: card.source_version,
    title: card.title, name: source.text, time: source.t, kind: source.frame ? 'frame' : 'point', entryId: '', done: false,
  };
  return resolvePlanSource(item, card) ? item : null;
}

// Only use exact text and times returned by this version of the saved card.
function proofAt(card: Card, time: string, text: string, visual = false) {
  const frame = card.frames.findIndex(f => f.t === time && f.caption === text);
  if (visual && frame >= 0) return 'f' + frame;
  const point = card.key_points.findIndex(p => p.t === time && p.text === text);
  if (point >= 0) return 'p' + point;
  if (frame >= 0) return 'f' + frame;
  const entity = card.entities.findIndex(e => e.t === time && e.name === text);
  if (entity >= 0) return 'e' + entity;
}

export function resolvePlanSource(item: PlanItem, card?: Card) {
  if (!card || card.id !== item.itemId || card.created_at !== item.createdAt || card.title_only
    || (card.status !== 'done' && card.status !== 'partial')
    || (item.sourceVersion && card.source_version !== item.sourceVersion)) return;
  if (item.study) {
    if (!item.sourceVersion || card.depth !== 'full' || !validStudy(item.study)) return;
    const refs = item.study.lines.map(line => evidence(card, line.proof));
    if (refs.some(row => !row?.t || row.start == null || !Number.isFinite(row.start) || row.start < 0
      || (card.video.duration != null && row.start >= card.video.duration))) return;
    const first = refs[0]!;
    if (first.t !== item.time) return;
    return { preview: first.frame?.url, params: { id: String(item.itemId), version: card.source_version },
      study: item.study };
  }
  if (item.guideVersion) {
    if (!item.sourceVersion || !card.guide?.steps.length || item.guideVersion !== card.guide.version
      || card.depth !== 'full') return;
    const first = card.guide.steps[0].frame_index;
    return {
      preview: first == null ? undefined : card.frames[first]?.url,
      params: { id: String(item.itemId), guide: '1', version: item.guideVersion },
    };
  }
  const entry = card.entries?.find(e => e.id === item.entryId);
  if (item.entryId && !entry) return;
  if (!item.moment) {
    // Plans created before version tracking retain their original entry, name and timestamp.
    if (!entry || entry.name !== item.name || entry.t !== item.time) return;
  } else if (!item.sourceVersion || !item.time || card.depth !== 'full') return;

  const moment = item.time && card.depth === 'full' ? item.time : undefined;
  const proof = item.moment && moment ? item.proof || proofAt(card, moment, item.name) : undefined;
  const selected = proof ? evidence(card, proof) : undefined;
  if (proof && (!selected || selected.t !== moment || selected.text !== item.name)) return;
  if (item.moment && !proof && !(entry && entry.t === moment && entry.name === item.name)) return;
  // The server rounds fractional seconds for display. A rounded label alone cannot identify an image.
  const start = selected ? selected.start : entry?.start_s;
  const frame = selected?.frame ?? (moment && start != null
    ? card.frames.find(f => f.t === moment && f.start_s === start) : undefined);
  return {
    entry,
    preview: moment ? frame?.url : card.video.thumbnail_url,
    params: { id: String(item.itemId), version: card.source_version,
      ...(entry && { entryId: entry.id }), ...(moment && { moment }), ...(proof && { proof }) },
  };
}

export function momentItem(card: Card, hit: Citation): PlanItem | undefined {
  if (!hit.source_version || hit.source_version !== card.source_version || hit.item_id !== card.id
    || !hit.t || hit.start_s == null || !Number.isFinite(hit.start_s) || hit.start_s < 0
    || hit.kind === 'unverified' || hit.kind === 'overview') return;
  const seconds = hit.t.split(':').reduce((n, part) => 60 * n + Number(part), 0);
  if (seconds !== hit.start_s || (card.video.duration != null && seconds >= card.video.duration)) return;
  const item: PlanItem = {
    moment: true, proof: proofAt(card, hit.t, hit.note, hit.kind === 'visual'),
    itemId: card.id, createdAt: card.created_at, sourceVersion: card.source_version,
    title: card.title, name: hit.note, time: hit.t, kind: 'moment', entryId: hit.entry_id || '', done: false,
  };
  return resolvePlanSource(item, card) ? item : undefined;
}
