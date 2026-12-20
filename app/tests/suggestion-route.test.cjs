const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareSuggestion, takeSuggestion, visibleIdeas } = require('../src/lib/suggestionRoute.ts');

const saved = [1, 2].map(id => ({ id, status: 'done', depth: 'full', created_at: 'before', source_version: 'checked',
  entries: [{ id: 'e0' }], title: 'private title' }));
const scope = 'server-a/user1';

test('For you transfers fresh saves once, in the proposed order, without serializing a source into navigation', () => {
  const key = prepareSuggestion(scope, 'plan', saved);
  assert(!key.includes('private') && !key.includes(scope));
  const fresh = saved.map(c => ({ ...c, title: 'fresh' }));
  assert.deepEqual(takeSuggestion(key, scope, 'plan', [...fresh].reverse()), fresh);
  assert.equal(takeSuggestion(key, scope, 'plan', fresh), undefined);
});

test('A suggestion is invalidated as a whole on a scope, action, source or eligibility change', () => {
  const reject = (cards, account = scope, mode = 'plan') => {
    const key = prepareSuggestion(scope, 'plan', saved);
    assert.equal(takeSuggestion(key, account, mode, cards), undefined);
  };
  reject(saved, 'server-b/user1');
  reject(saved, 'server-a/user2');
  reject(saved, scope, 'compare');
  reject(saved.slice(0, 1));
  for (const change of [{ created_at: 'new' }, { source_version: 'updated' }, { entries: [] },
    { title_only: true }, { depth: 'caption' }, { status: 'failed' }]) reject([saved[0], { ...saved[1], ...change }]);
  const key = prepareSuggestion(scope, 'compare', [saved[0], saved[0]]);
  assert.equal(takeSuggestion(key, scope, 'compare', saved), undefined);
});

test('A late or superseded handoff cannot replace the latest one', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100 });
  const first = prepareSuggestion(scope, 'compare', saved);
  const second = prepareSuggestion(scope, 'plan', saved);
  assert.equal(takeSuggestion(first, scope, 'compare', saved), undefined);
  t.mock.timers.tick(120001);
  assert.equal(takeSuggestion(second, scope, 'plan', saved), undefined);
});

test('One choice per kind, skipping active work, snoozes, hidden kinds and the disabled state', () => {
  const prefs = { enabled: true, muted: [], hidden: {} };
  const list = ['intent', 'intent', 'related', 'rediscover'].map((kind, id) => ({ id: String(id), kind, cards: [{ id }] }));
  const ids = (extra = {}, exclude = []) => visibleIdeas(list, { ...prefs, ...extra }, exclude, 9).map(x => x.id);
  assert.deepEqual(ids(), ['0', '2', '3']);
  assert.deepEqual(ids({ enabled: false }), []);
  assert.deepEqual(ids({ muted: ['related'], hidden: { 0: 10 } }), ['1', '3']);
  assert.deepEqual(ids({ hidden: { 0: 9 } }, [2, 3]), ['0']);
});
