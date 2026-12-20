// node --experimental-strip-types --test tests/comparison.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { comparableKinds, comparisonRows, differentVideo } = require('../src/lib/comparison.ts');

function product(id, name, fields) {
  const entry = { id: 'product-' + id, kind: 'product', name, fields, source: 'video', t: '00:01', start_s: 1 };
  return { entry, card: { id, source_version: 'v' + id, video: { id, duration: 60 }, status: 'done',
    entries: [entry], key_points: [], frames: [], depth: 'full' } };
}

function point(s, text) {
  return { start_s: s, t: '00:' + String(s).padStart(2, '0'), text };
}

test('only the same kind from separate videos is comparable, even for multiple saves', () => {
  const a = product(1, 'Air', {}), b = product(2, 'Air', {});
  const c = product(3, 'Gym', {});
  c.entry.kind = 'place';
  assert.deepEqual([...comparableKinds([a.card, b.card, c.card])], ['product']);
  assert.deepEqual(comparisonRows(a, c), []);
  b.card.video.id = a.card.video.id;
  assert.equal(differentVideo(a.card, b.card), false);
  assert.equal(comparableKinds([a.card, b.card]).size, 0);
});

test('price evidence identifies its own second, absent fields stay unknown', () => {
  const a = product(1, 'Air', { price: '$90', model: 'Air Lite' });
  const b = product(2, 'Pro', { model: 'Pro', price: 'not stated' });
  a.card.key_points = [point(1, 'Air is small'), point(17, 'Air costs $90')];
  const [price, model] = comparisonRows(a, b);
  assert.equal(price.cells[0].evidence[0].t, '00:17');
  assert.equal(price.cells[0].evidence[0].proof, 'p1');
  assert.equal(price.cells[1].value, undefined);
  assert.deepEqual(model.cells[0].evidence, []);
});

test('conflicting stated prices remain separate, discounts and other models are excluded', () => {
  const a = product(1, 'Air', { price: '$90' }), b = product(2, 'Pro', { price: '$20' });
  a.card.entries.push(b.entry);
  a.card.key_points = [point(5, 'Air costs $90'), point(10, 'Air price $100'), point(12, 'Air discount price $20'),
    point(18, 'Pro costs $20'), point(21, 'Air and Pro cost $200'), point(33, 'Price $40')];
  const value = comparisonRows(a, b)[0].cells[0];
  assert.equal(value.conflict, true);
  assert.deepEqual(value.evidence.map(hit => hit.value), ['$90', '$100']);
});

test('visual evidence is specific, versioned and in range', () => {
  const a = product(1, 'Air', { visual: 'Blue wings' }), b = product(2, 'Pro', {});
  a.card.frames = [{ caption: 'Air — Blue wings', t: '00:01', start_s: 1 }];
  const proof = () => comparisonRows(a, b)[0].cells[0].evidence;
  assert.equal(proof()[0].proof, 'f0');
  a.card.frames[0].t = '00:03';
  assert.deepEqual(proof(), []);
  a.card.frames[0].t = '00:01';
  a.card.depth = 'caption';
  assert.deepEqual(proof(), []);
  a.card.depth = 'full';
  a.card.source_version = undefined;
  assert.deepEqual(proof(), []);
});

test('do not confuse numbers between attributes or use a truncated figure', () => {
  const a = product(1, 'Air', { width: '20 cm' }), b = product(2, 'Pro', {});
  a.card.key_points = [point(5, 'Air width 120 cm, height 20 cm'), point(7, 'Air width 20 cm')];
  assert.equal(comparisonRows(a, b)[0].cells[0].evidence[0].t, '00:07');
});
