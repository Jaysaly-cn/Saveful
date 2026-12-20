const test = require('node:test');
const assert = require('node:assert/strict');
const { guideKey, restoreGuide, updateGuide } = require('../src/lib/guideState.ts');

const card = { id: 36, created_at: 'first', source_version: 's1', guide: {
  steps: ['Strawberries', 'Mango', 'Blackberries', 'Mint'], prep: ['Yogurt', 'Fruit'], version: 'g1',
} };
const confirm = { type: 'confirm' };
const save = (raw, action) => JSON.stringify(updateGuide(card, raw, action));

test('guide progress is isolated per library, account and save, even on ID reuse', () => {
  const key = guideKey('host/a', card);
  assert.notEqual(key, guideKey('host/b', card));
  assert.notEqual(key, guideKey('other/a', card));
  assert.notEqual(key, guideKey('host/a', { ...card, id: 37 }));
  assert.notEqual(key, guideKey('host/a', { ...card, created_at: 'again' }));
});

test('guide resumes where the user paused, without credit for browsing or preparing', () => {
  let raw = save(null, { type: 'prep', index: 1 });
  raw = save(save(raw, confirm), confirm);
  const saved = restoreGuide(card, raw).state;
  assert.equal(saved.current, 2);
  assert.deepEqual(saved.done, [0, 1]);
  assert.deepEqual(saved.prepared, [1]);
  raw = save(raw, { type: 'jump', index: 3 });
  assert.equal(restoreGuide(card, raw).state.current, 3);
  assert.deepEqual(restoreGuide(card, raw).state.done, [0, 1]);
  raw = save(raw, confirm);
  assert.equal(restoreGuide(card, raw).state.current, 2);
  raw = save(save(raw, { type: 'jump', index: 0 }), confirm);
  assert.equal(restoreGuide(card, raw).state.done.length, 3);
  const finished = save(raw, confirm);
  assert.equal(restoreGuide(card, finished).state.done.length, 4);
  assert.deepEqual(updateGuide(card, finished, { type: 'restart' }), restoreGuide(card, null).state);
});

test('changed evidence or guide revision needs explicit review before resetting', () => {
  const raw = save(null, confirm);
  for (const updated of [{ ...card, source_version: 's2' }, { ...card, guide: { ...card.guide, version: 'g2' } }]) {
    assert.equal(guideKey('a', updated), guideKey('a', card));
    const progress = restoreGuide(updated, raw);
    assert.equal(progress.stale, true);
    assert.deepEqual(progress.state.done, []);
    assert.throws(() => updateGuide(updated, raw, confirm));
    const reset = updateGuide(updated, raw, { type: 'restart' });
    assert.equal(restoreGuide(updated, JSON.stringify(reset)).stale, false);
    assert.deepEqual(restoreGuide(card, raw).state.done, [0]);
  }
});

test('invalid local data or out-of-range selections never overwrite saved progress', () => {
  const state = updateGuide(card, null, confirm);
  for (const raw of ['{', 'null', JSON.stringify({ ...state, current: 4 }),
    JSON.stringify({ ...state, done: [0, 0] }), JSON.stringify({ ...state, prepared: [4] })]) {
    assert.throws(() => updateGuide(card, raw, confirm));
    assert.throws(() => updateGuide(card, raw, { type: 'restart' }));
  }
  assert.throws(() => updateGuide(card, null, { type: 'jump', index: -1 }));
  assert.throws(() => updateGuide(card, null, { type: 'prep', index: 2 }));
});
