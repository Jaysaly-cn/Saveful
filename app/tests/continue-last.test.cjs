const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith('./') && context.parentURL?.endsWith('/continueState.ts')
      ? specifier + '.ts' : specifier, context);
  }
});
const { checkedStep, continueKeys, latestTask, pendingStep } = require('../src/lib/continueState.ts');
hooks.deregister();
const { guideKey, updateGuide } = require('../src/lib/guideState.ts');
const { entryItem, planKey, proofItem } = require('../src/lib/planSources.ts');

const scope = 'server/alex';
const card = {
  id: 36, title: 'Fruit bowl', created_at: 'original', status: 'done', depth: 'full',
  source_version: 's1', video: { duration: 25 },
  guide: { version: 'g1', prep: ['Fruit'], steps: [0, 1, 2].map(i => ({ point_index: i, frame_index: i })) },
  key_points: [1, 8, 16].map(s => ({ t: '00:' + String(s).padStart(2, '0'), start_s: s, text: 'Add fruit' })),
  frames: [1, 8, 17].map(start_s => ({ start_s, url: '/frame' + start_s })),
  entries: ['a', 'b', 'c'].map(id => ({ id, kind: 'tip', name: id, t: null })),
};
const entries = card.entries.map(e => entryItem(card, e));
const started = [{ ...entries[0], done: true }, entries[1], entries[2]];
const plan = { id: 'p1', name: 'Photo shoot', items: started, progress: checkedStep(started, 0) };
const state = updateGuide(card, null, { type: 'confirm' });
const key = guideKey(scope, card);
const store = progress => new Map([[key, JSON.stringify(progress)]]);
const get = (progress, plans = [], cards = [card]) => latestTask(scope, cards, plans, store(progress));

test('browsing a guide or a plan alone never schedules a task', () => {
  const preview = updateGuide(card, null, { type: 'jump', index: 2 });
  assert.equal(get(preview, [{ ...plan, items: entries, progress: undefined, lastOpened: planKey(entries[1]) }]), undefined);
  const prepared = updateGuide(card, null, { type: 'prep', index: 0 });
  assert.equal(get(prepared).step, 1);
  assert.equal(get(updateGuide(card, JSON.stringify(prepared), { type: 'prep', index: 0 })), undefined);
});

test('the latest active task wins after reload and hiding it keeps the saved progress', () => {
  const data = store({ ...state, progressAt: plan.progress.at + 1 });
  const latest = () => latestTask(scope, [card], [plan], data);
  const guide = latest();
  assert.deepEqual([guide.kind, guide.step], ['guide', 2]);
  data.set(guide.hiddenKey, String(guide.at));
  assert.deepEqual([latest().kind, latest().step], ['plan', 2]);
  data.set(latest().hiddenKey, String(latest().at));
  assert.equal(latest(), undefined);
  assert.equal(JSON.parse(data.get(key)).done.length, 1);
  const next = updateGuide(card, data.get(key), { type: 'confirm' });
  data.set(key, JSON.stringify({ ...next, progressAt: guide.at + 1 }));
  assert.equal(latest().step, 3);
  assert.equal(get(updateGuide(card, data.get(key), { type: 'confirm' })), undefined);
});

test('an old library or reused video id cannot restore another account’s progress', () => {
  const data = store(state);
  const keys = continueKeys(scope, [card], [plan]);
  for (const other of ['server/bob', 'other/alex']) {
    assert.equal(latestTask(other, [card], [], data), undefined);
    assert.equal(continueKeys(other, [card], [plan]).some(k => keys.includes(k)), false);
  }
  for (const changed of [{ source_version: 's2' }, { created_at: 'new' }, { status: 'failed' },
    { title_only: true }, { guide: { ...card.guide, version: 'g2' } }, { frames: [] }, { key_points: [] }]) {
    assert.equal(get(state, [], [{ ...card, ...changed }]), undefined);
  }
  assert.equal(get(state, [], []), undefined);
  assert.equal(latestTask(scope, [card], [plan], new Map([[key, '{broken']])).kind, 'plan');
});

test('plan resume follows the exact unfinished item across reorder, undo and source replacement', () => {
  const moved = { ...plan, items: [started[2], started[0], started[1]] };
  assert.equal(get(null, [moved]).step, 3);
  assert.equal(pendingStep(moved).entryId, 'b');
  assert.equal(pendingStep({ ...plan, items: [started[0], started[2]] }), undefined);
  assert.equal(get(null, [plan], [{ ...card, entries: [card.entries[0]] }]), undefined);
  assert.equal(get(null, [plan], [{ ...card, source_version: 's2' }]), undefined);
  const done = started.map(i => ({ ...i, done: true }));
  assert.equal(get(null, [{ ...plan, items: done, progress: checkedStep(done, 2) }]), undefined);
  const undone = done.map((i, n) => ({ ...i, done: n !== 2 }));
  assert.equal(get(null, [{ ...plan, items: undone, progress: checkedStep(undone, 2) }]).step, 3);
});

test('a plan cannot silently resume at a different point at the same second', () => {
  const shared = { ...card, key_points: [card.key_points[0], { ...card.key_points[0], text: 'Check lighting' }] };
  const items = [{ ...proofItem(shared, 'p0'), done: true }, proofItem(shared, 'p1')];
  const exact = { ...plan, items, progress: checkedStep(items, 0) };
  assert.equal(get(null, [exact], [shared]).step, 2);
  assert.equal(get(null, [exact], [{ ...shared, key_points: [...shared.key_points].reverse() }]), undefined);
});

test('legacy paused progress remains recoverable but does not outrank fresh activity', () => {
  const legacy = { ...state, progressAt: undefined };
  assert.equal(get(legacy).step, 2);
  assert.equal(get(legacy, [plan]).kind, 'plan');
  assert.equal(get(null, [{ ...plan, progress: undefined }]).step, 2);
});
