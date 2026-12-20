const test = require('node:test');
const assert = require('node:assert/strict');
const { placePreviews, sampleFlorist, checkArrival, samePlaceSource, venueKey } = require('../src/lib/nearby.ts');

const place = { kind: 'place', name: '30 St Mary Axe (The Gherkin)', address: '30 St Mary Axe', city: 'London', t: '00:00' };
const card = {
  id: 41, title: 'London', status: 'done', source_version: 'v1', created_at: 'first', depth: 'full',
  entities: [
    { kind: 'place', name: 'Garden' }, { kind: 'place', name: 'Tokyo', city: 'Tokyo', address: 'Tokyo' },
    { kind: 'place', name: 'International Space Station', city: '', address: '' }, place,
  ],
};

test('only reviewable venues make the picker and the source keeps its original entity index', () => {
  const places = placePreviews([card, { ...card, status: 'partial' }, { ...card, source_version: '' },
    { ...card, title_only: true }, { ...card, status: 'imported' }]);
  assert.equal(places.length, 1);
  assert.deepEqual(places[0].source, { id: '41', created: 'first', version: 'v1', proof: 'e3', moment: '00:00' });
  assert.ok(samePlaceSource(places[0], card));
  for (const changed of [{ id: 42 }, { created_at: 'second' }, { source_version: 'v2' },
    { entities: [place] }, { entities: card.entities.map(x => ({ ...x, t: '00:01' })) }]) {
    assert.equal(samePlaceSource(places[0], { ...card, ...changed }), false);
  }
  assert.equal(samePlaceSource(sampleFlorist, card), false);
  assert.equal(placePreviews([{ ...card, depth: 'caption' }])[0].source.proof, undefined);
});

test('one alert per address regardless of source and distinct sample namespace', () => {
  const names = [place, { ...place, name: 'The Gherkin', address: '30 ST MARY AXE' }, { ...place, city: 'York' }];
  const keys = names.map(x => venueKey(placePreviews([{ ...card, entities: [x] }])[0]));
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
  assert.notEqual(keys[0], venueKey({ ...sampleFlorist, city: place.city, address: place.address }));
});

test('arrival requires confirmation, opt-in, permitted hours and an in-range distance', () => {
  const testInput = { enabled: true, confirmed: true, hour: 14, radius: 300, distance: 240 };
  const arrival = changes => checkArrival({ ...testInput, ...changes });
  for (const hour of [8, 14, 21]) assert.equal(arrival({ hour, distance: 300 }), 'show');
  for (const hour of [22, 23, 0, 7]) assert.equal(arrival({ hour }), 'quiet');
  assert.equal(arrival({ enabled: false }), 'off');
  assert.equal(arrival({ confirmed: false }), 'off');
  assert.equal(arrival({ radius: 100 }), 'outside');
  assert.equal(arrival({ distance: -1 }), 'outside');
  assert.equal(arrival({ previous: 'sent' }), 'repeat');
  assert.equal(arrival({ previous: 'ignored' }), 'ignored');
});
