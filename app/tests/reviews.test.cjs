const {test} = require('node:test');
const assert = require('node:assert/strict');
const {catalog, groupReviews, statements, withinLimits} = require('../src/lib/reviews.ts');

const video = (id, source = id) => ({id, video: { source_url: 'url/' + source, author: 'Studio' },
  entries: [{id: 'w1', name: 'Warrior I', review_key: 'move1', kind: 'workout'},
            {id: 'w2', name: 'Warrior II', review_key: 'move2', kind: 'workout'}]});

test('one subject spans creators and videos, but a duplicate save adds no new perspective', () => {
  const cards = [video(1), video(2), video(3, 1)];
  const groups = catalog(cards);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].reviews.map(r => r.card.id), [1,2]);
  const selected = groups.flatMap(g => g.reviews);
  const [one, two] = groupReviews(selected);
  assert.deepEqual(one.indices, [0,1]);
  assert.deepEqual(two.indices, [2,3]);
  const cells = ['3 breaths','No pause','3 breaths',null].map(x => x && {value:x});
  assert.deepEqual(statements(cells, one).map(s=>s.indices), [[0],[1]]);
  assert.deepEqual(statements(cells, two).map(s=>s.indices), [[2]]);
  assert.ok(withinLimits(selected));
});

test('agreement requires matching values and units, not majority voting', () => {
  const group = {indices:[0,1,2,3]};
  const values = ['7,500 mAh','7500mAh','7500Wh',null].map(x=>x && {value:x});
  assert.deepEqual(statements(values, group).map(s=>s.indices), [[0,1],[2]]);
  assert.equal(withinLimits(Array.from({length:7}, (_,i)=>({card:video(i)}))), false);
  const copies = Array.from({length:13}, (_,i)=>({card:video(i),entry:video(i).entries[0]}));
  assert.equal(withinLimits(copies), false);
  assert.equal(withinLimits(copies.slice(0,12)), true);
});
