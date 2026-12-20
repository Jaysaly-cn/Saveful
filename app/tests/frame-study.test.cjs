const test = require('node:test');
const assert = require('node:assert/strict');
const { frameChoices, canStudyFrames, choosePair, recommendFrames, replaceFrame, framePick,
  rememberPair, loadPair } = require('../src/lib/frameStudy.ts');

const time = s => '00:' + String(s).padStart(2, '0');
const frame = s => ({ url: '/frame' + s, t: time(s), start_s: s, caption: 'Shot ' + s });
const card = {
  id: 2, created_at: 'today', source_version: 'v1', title: 'Training drills', type: 'workout',
  status: 'done', depth: 'full', video: { duration: 20 },
  frames: [frame(1), frame(2), frame(4), frame(11)],
  key_points: [2, 11].map(s => ({ t: time(s), start_s: s })),
  entries: [2, 11].map(s => ({ name: 'Move ' + s, source: 'video', t: time(s), start_s: s })),
};
const rows = frameChoices(card);
const pair = choosePair(rows);

test('frame studies prefer exact anchors over opening shots, using the original proof indices', () => {
  assert.equal(recommendFrames(card), true);
  assert.deepEqual(framePick(pair).lines, [{ proof: 'f1', label: 'Move 2' }, { proof: 'f3', label: 'Move 11' }]);
  const other = { ...card, type: 'recipe', title: 'Pouring a design', entries: [],
    frames: [frame(12), frame(2), frame(6)] };
  assert.equal(recommendFrames(other), true);
  const next = choosePair(frameChoices(other));
  assert.deepEqual(next.map(r => [r.proof, r.frame.t]), [['f1', '00:02'], ['f0', '00:12']]);
  assert.equal(next[1].label, 'Shot 12');
});

test('a saved pair restores its exact order and never substitutes missing sources', () => {
  const changed = replaceFrame(pair, 1, rows[2]);
  assert.deepEqual(changed, [rows[1], rows[2]]);
  assert.equal(replaceFrame(pair, 0, rows[3]), pair);
  const pick = framePick([...changed].reverse());
  assert.deepEqual(choosePair(rows, pick), [rows[2], rows[1]]);
  assert.equal(choosePair(rows.slice(2), pick), undefined);
  assert.equal(choosePair(rows, { ...pick, lines: [pick.lines[0], pick.lines[0]] }), undefined);
  assert.equal(choosePair(rows, { ...pick, kind: 'objects' }), undefined);
});

test('invalid, duplicate, or caption-only frames cannot make a study', () => {
  assert.equal(canStudyFrames({ ...card, depth: 'caption' }), false);
  assert.equal(canStudyFrames({ ...card, frames: [frame(1), frame(1), frame(-1), frame(20), frame(NaN)] }), false);
  assert.equal(canStudyFrames({ ...card, type: 'place' }), true);
  assert.equal(recommendFrames({ ...card, type: 'place' }), false);
  assert.equal(recommendFrames({ ...card, guide: {} }), false);
  assert.equal(recommendFrames({ ...card, tool: 'compare' }), false);
});

test('a session restores a draft only for the same account, save and revision, below a supplied reference', () => {
  const swapped = [pair[1], pair[0]];
  rememberPair('library:user', card, swapped);
  assert.deepEqual(loadPair('library:user', card, rows), swapped);
  assert.deepEqual(loadPair('library:user', card, rows, framePick(pair)), pair);
  assert.deepEqual(loadPair('library:other', card, rows), pair);
  assert.deepEqual(loadPair('library:user', { ...card, source_version: 'v2' }, rows), pair);
  assert.deepEqual(loadPair('library:user', { ...card, created_at: 'tomorrow' }, rows), pair);
});
