const test = require('node:test');
const assert = require('node:assert/strict');
const { supplies, dishSymbol } = require('../src/lib/kitchen.ts');
const dish = (dish, names) => ({ dish, prep: names.map(text => ({ text, seasoning: text === 'Salt' })) });
const recipes = [dish('Eggs', ['Salt', '2 eggs']), dish('Soup', ['Salt', '1 egg'])];

test('shopping groups exact supply labels without merging amounts or losing a dish', () => {
  const all = supplies(recipes, [0, 1], false, {});
  assert.equal(all.length, 3);
  assert.deepEqual(all[0].ids, ['0:prep:0', '1:prep:0']);
  const missing = supplies(recipes, [0, 1], true, { '0:prep:0': true });
  const salt = missing.find(row => row.text === 'Salt');
  assert.deepEqual(salt.ids, ['1:prep:0']);
  assert.deepEqual(salt.dishes, ['Soup']);
  assert.deepEqual(supplies(recipes, [], false, {}), []);
  assert.deepEqual(supplies(recipes, [1], true, { '1:prep:0': true, '1:prep:1': true }), []);
  assert.equal(dishSymbol('肉末粉丝'), '🍜');
  assert.equal(dishSymbol('炒青菜'), '🥬');
});
