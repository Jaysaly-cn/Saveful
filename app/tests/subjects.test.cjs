const test = require('node:test');
const assert = require('node:assert/strict');
const { anchorSelection, subjects, subjectTarget, mentions } = require('../src/lib/comparison.ts');

test('subject selection resolves a late mention while retaining both sets of fields', () => {
  const entries = [
    { id: 'a', compare_id: 'a', name: 'K2', fields: { price: '$150', brand: 'Nova' } },
    { id: 'b', compare_id: 'b', name: 'K2 Pro', fields: { price: '$450' } },
    { id: 'c', compare_id: 'a', name: 'K2 Standard Edition', fields: { price: '$200', brand: 'nova', pros: 'Light' } },
  ];
  const card = { entries };
  assert.deepEqual(subjects(card).map(e => e.id), ['a', 'b']);
  assert.equal(anchorSelection({card, entry:entries[2]}).entry.id, 'a');
  assert.equal(mentions(card,entries[0]).length, 2);
  assert.deepEqual(subjectTarget(card,entries[0]).entry.fields, {price:'$150 · $200',brand:'Nova',pros:'Light'});
  assert.equal(entries[0].fields.price, '$150');
  assert.equal(subjects({entries:[{id:'legacy'}]}).length, 1);
});
