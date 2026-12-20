// node --experimental-strip-types --test tests/round7.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { sortSaves } = require('../src/lib/libraryOrder.ts');
const { comparisonRows, matrixRows, linkedPoints, videoColumn } = require('../src/lib/comparison.ts');

const items = [null, 25, 9].map((n, i) => ({
  card: { id: i + 1, title: ['Episode 10', 'Episode 2', 'Episode 3'][i], created_at: '2026-12-0' + (i + 1),
    video: { id: i, duration: n }, type_fields: {}, frames: [], key_points: [], depth: 'full' },
  entry: { name: ['Tea', 'Rice', 'Pear'][i], kind: ['tip', 'product', 'recipe'][i], start_s: n },
}));

test('library sort keeps unknown timings last and preserves relevance and input order', () => {
  const ids = order => sortSaves(items, order, false).map(x => x.card.id);
  assert.deepEqual(ids('newest'), [3, 2, 1]);
  assert.deepEqual(ids('oldest'), [1, 2, 3]);
  assert.deepEqual(ids('kind'), [2, 3, 1]);
  assert.deepEqual(ids('time'), [3, 2, 1]);
  const videos = items.map(({card}) => ({card}));
  assert.deepEqual(sortSaves(videos, 'name', false).map(x => x.card.id), [2, 3, 1]);
  assert.deepEqual(ids('short'), [3, 2, 1]);
  assert.deepEqual(ids('long'), [2, 3, 1]);
  assert.deepEqual(sortSaves(items, 'auto', true).map(x => x.card.id), [1, 2, 3]);
});

test('same-video variants use separate price moments, rejecting shared and ambiguous evidence', () => {
  const entries = ['X500', 'X500 Pro', 'X500 Pro Max'].map((name, i) => ({
    id: String(i + 1), kind: 'product', name, fields: { price: '¥' + (i + 1) + '000 (1TB)' }, source: 'video',
  }));
  const card = { ...items[1].card, entries, source_version: 'v1', key_points: [
    'X500 price ¥1,000', 'X500 Pro costs ¥2,000', 'X500 Pro Max price ¥3,000', 'X500 and X500 Pro cost ¥1,000',
  ].map((text, i) => ({ t: '00:0' + i, start_s: i, text })) };
  const targets = entries.map(entry => ({ entry, card }));
  const price = matrixRows(targets)[0];
  assert.deepEqual(price.cells.map(c => c.evidence.map(e => e.proof)), [['p0'], ['p1'], ['p2']]);
  assert.deepEqual(targets.map(t => linkedPoints(t).length), [1, 1, 1]);
  assert.equal(comparisonRows(targets[0], targets[1])[0].cells.length, 2);
  assert.deepEqual(comparisonRows(targets[0], targets[0]), []);
  assert.equal(linkedPoints(videoColumn(card)).length, 4);
  assert.equal(matrixRows([...targets, videoColumn(items[0].card)])[0].cells[3].value, undefined);
});
