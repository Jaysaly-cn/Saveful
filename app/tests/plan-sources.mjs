// Run in app with Node 22.18+ and node --test tests/plan-sources.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { entryItem, guideItem, momentItem, planKey, proofItem, resolvePlanSource } from '../src/lib/planSources.ts';

const entry = { name: 'Camera', t: '00:03', id: 'camera', kind: 'product', source: 'video' };
const card = {
  id: 9, created_at: 'first', source_version: 'v1', status: 'done', depth: 'full', title: 'Preview',
  video: { thumbnail_url: '/cover', duration: 120 }, entries: [entry],
  key_points: [{ t: '00:12', start_s: 12, text: 'Battery' }, { t: '00:12', start_s: 12, text: 'Weight' },
    { t: '00:18', start_s: 18, text: 'Lens' }],
  frames: [{ t: '00:12', start_s: 12, url: '/frame', caption: 'Black camera' }], entities: [{ t: '00:23', name: 'Studio' }],
};
const citation = { item_id: 9, entry_id: 'camera', source_version: 'v1', t: '00:12', start_s: 12, note: 'Weight', kind: 'point' };

test('same entry retains distinct facts after reorder and persistence', () => {
  const weight = momentItem(card, citation);
  const lens = momentItem(card, { ...citation, note: 'Lens', t: '00:18', start_s: 18 });
  assert.notEqual(planKey(weight), planKey(lens));
  assert.notEqual(planKey(weight), planKey(entryItem(card, entry)));
  const copy = JSON.parse(JSON.stringify([weight, lens])).reverse();
  const [first, second] = copy.map(item => resolvePlanSource(item, card));
  assert.equal(first.params.moment, '00:18');
  assert.equal(first.params.proof, 'p2');
  assert.equal(first.preview, undefined);
  assert.equal(second.params.moment, '00:12');
  assert.equal(second.params.proof, 'p1');
  assert.equal(second.preview, '/frame');
});

test('standalone frame and entity use their own evidence, never the cover', () => {
  const frame = momentItem(card, { ...citation, entry_id: null, kind: 'visual', note: 'Black camera' });
  assert.equal(resolvePlanSource(frame, card).params.proof, 'f0');
  assert.equal(resolvePlanSource(frame, card).params.entryId, undefined);
  const place = momentItem(card, { ...citation, entry_id: null, t: '00:23', start_s: 23, note: 'Studio' });
  assert.equal(resolvePlanSource(place, card).params.proof, 'e0');
  assert.equal(resolvePlanSource(place, card).preview, undefined);
});

test('reject unavailable or mismatched evidence and reused ids', () => {
  const item = momentItem(card, citation);
  for (const change of [{ source_version: 'new' }, { created_at: 'again' }, { depth: 'caption' },
    { status: 'failed' }, { key_points: [] }, { entries: [] }]) {
    assert.equal(resolvePlanSource(item, { ...card, ...change }), undefined);
  }
  assert.equal(resolvePlanSource(item, undefined), undefined);
  for (const change of [{ t: null }, { start_s: null }, { start_s: 8 }, { note: 'Different' },
    { kind: 'unverified' }, { source_version: 'new' }, { item_id: 100 }]) {
    assert.equal(momentItem(card, { ...citation, ...change }), undefined);
  }
});

test('legacy plans reopen the original entry only', () => {
  const legacy = { itemId: 9, createdAt: 'first', entryId: 'camera', name: 'Camera', time: '00:03', kind: 'product' };
  assert.equal(resolvePlanSource(legacy, card).params.entryId, entry.id);
  assert.equal(resolvePlanSource(legacy, { ...card, created_at: 'again' }), undefined);
  assert.equal(resolvePlanSource(legacy, { ...card, entries: [{ ...entry, t: '00:05' }] }), undefined);
});

test('whole guides stay one versioned step with independent completion', () => {
  const guide = { version: 'g1', steps: [0, 1, 2, 3].map(i => ({ action: 'Step ' + i, point_index: i, frame_index: 0 })) };
  const saved = { ...card, guide };
  const item = guideItem(saved);
  assert.equal(item.done, false);
  assert.equal(item.time, null);
  assert.equal(planKey(guideItem(saved)), planKey(item));
  assert.deepEqual(resolvePlanSource({ ...item, done: true }, saved).params, { id: '9', guide: '1', version: 'g1' });
  assert.equal(resolvePlanSource(item, saved).preview, '/frame');
  assert.notEqual(planKey(item), planKey(proofItem(saved, 'p0')));
  assert.notEqual(planKey(item), planKey(guideItem({ ...saved, guide: { ...guide, version: 'g2' } })));
  for (const change of [{ guide: undefined }, { guide: { ...guide, version: 'g2' } }, { source_version: 'v2' },
    { created_at: 'reused' }, { depth: 'caption' }, { title_only: true }, { status: 'queued' }]) {
    assert.equal(resolvePlanSource(item, { ...saved, ...change }), undefined);
  }
  assert.equal(resolvePlanSource(item), undefined);
});

test('same-second facts and frames remain distinct while Ask and detail deduplicate the same proof', () => {
  const saved = { ...card, frames: [...card.frames, { ...card.frames[0], url: '/another' }] };
  const items = ['p0', 'p1', 'f0', 'f1'].map(proof => proofItem(saved, proof));
  assert.equal(new Set(items.map(planKey)).size, 4);
  assert.equal(planKey(momentItem(saved, citation)), planKey(items[1]));
  assert.equal(resolvePlanSource(items[3], saved).preview, '/another');
  assert.equal(resolvePlanSource(items[3], saved).params.proof, 'f1');
  assert.equal(resolvePlanSource(items[3], card), undefined);
  assert.equal(resolvePlanSource(items[1], { ...card, key_points: [...card.key_points].reverse().slice(1) }), undefined);
  for (const invalid of ['p00', 'f-1', 'p3', 'p2other', 'f9', 'x0', '']) assert.equal(proofItem(saved, invalid), null);
  assert.equal(proofItem({ ...saved, source_version: undefined }, 'p0'), null);
  assert.equal(proofItem({ ...saved, depth: 'caption' }, 'f0'), null);
});

test('a text-only gesture reopens at 04:53 without a rounded frame, cover or neighboring image', () => {
  const point = { text: 'Clear badges', t: '04:53', start_s: 293 };
  const tip = { ...entry, name: 'Two fingers', t: point.t, start_s: point.start_s };
  const saved = { ...card, video: { ...card.video, duration: 700 }, key_points: [point], entries: [tip],
    frames: [{ caption: '', url: '/near', t: '04:53', start_s: 293.2 }, { url: '/other', t: '07:27', start_s: 447 }] };
  const selected = proofItem(saved, 'p0');
  const linked = resolvePlanSource(JSON.parse(JSON.stringify(selected)), saved);
  assert.equal(linked.preview, undefined);
  assert.deepEqual(linked.params, { id: '9', moment: '04:53', version: 'v1', proof: 'p0' });
  assert.equal(resolvePlanSource(entryItem(saved, tip), saved).preview, undefined);
  const still = proofItem(saved, 'f0');
  assert.equal(still.name, 'Frame at 04:53');
  assert.equal(resolvePlanSource(still, saved).preview, '/near');
  assert.equal(resolvePlanSource(selected, { ...saved, source_version: 'v2' }), undefined);
});
