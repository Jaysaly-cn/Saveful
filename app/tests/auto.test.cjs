const test = require('node:test');
const assert = require('node:assert/strict');
const { comparisonSet, activeDishes, draftGoal } = require('../src/lib/smartDefaults.ts');

test('comparison offers distinct subjects of one kind only', () => {
  const entry = (name, kind = 'product') => ({ name, id: name, kind });
  const entries = [entry('X'), entry('Pro'), entry('Pro Max'), entry('Pro MAX'),
    { ...entry('X detail'), compare_id: 'X' }, entry('Which to buy', 'tip')];
  const card = { status: 'done', entries };
  assert.deepEqual(comparisonSet(card).map(x => x.id), ['X', 'Pro', 'Pro Max']);
  assert.deepEqual(comparisonSet({ ...card, title_only: true }), []);
  assert.deepEqual(comparisonSet({ ...card, entries: entries.concat(entry('A', 'author'), entry('B', 'author')) }), []);
  assert.deepEqual(comparisonSet({ ...card, entries: entries.concat(['1', '2', '3', '4'].map(x => entry(x))) }), []);
  assert.equal(comparisonSet({ ...card, entries: [entry('A', 'workout'), entry('B', 'workout')] }).length, 2);
});

test('shopping proposes unfinished dishes only and respects opt-outs', () => {
  const dishes = Array(5).fill({ prep: ['A', 'B'], steps: ['1', '2'] });
  const checks = { '0:prep:0': true, '1:steps:1': true, '2:prep:0': true, '2:prep:1': true,
    '3:steps:0': true, '3:steps:1': true };
  assert.deepEqual(activeDishes(dishes, checks), [0, 1]);
  assert.deepEqual(activeDishes(dishes, { ...checks, '0:menu': false, '4:menu': true }), [1, 4]);
});

test('draft goals adapt to the selected sources without guessing mixed topics', () => {
  const goals = (type, photo = false) => draftGoal([{ type }, { type }], photo);
  assert.equal(draftGoal([{ type: 'place' }], false), '');
  assert.match(goals('place'), /day-by-day/);
  assert.match(goals('recipe'), /shopping/);
  assert.match(draftGoal([{ type: 'recipe' }, { type: 'recipe' }], false, true), /each drink/);
  assert.match(goals('workout'), /practice/);
  assert.match(goals('other', true), /shoot/);
  assert.match(draftGoal([{ type: 'recipe' }, { type: 'place' }], false), /practical checklist/);
});
