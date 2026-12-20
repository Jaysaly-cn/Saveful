const test = require('node:test');
const assert = require('node:assert/strict');
const { planKey, studyItem, resolvePlanSource, validStudy } = require('../src/lib/planSources.ts');

const card = {
  id: 8, created_at: 'abc', source_version: 'current', title: 'Studio shoot', depth: 'full', status: 'done',
  video: { duration: 30 }, frames: [{ t: '00:00', start_s: 0, url: '/table' }, { t: '00:03', start_s: 3, url: '/settings' }],
  key_points: [{ t: '00:05', start_s: 5, text: 'A close-up' }],
};
const chair = { proof: 'f0', label: 'Chair' };
const table = { proof: 'f0', label: 'Table' };
const make = (lines, kind = 'objects') => studyItem(card, { kind, lines, title: 'Setup' });

test('same-frame objects stay distinct, renaming preserves identity, pair order matters', () => {
  assert.notEqual(planKey(make([chair])), planKey(make([table])));
  assert.equal(planKey(make([chair, table])), planKey(make([table, { ...chair, label: 'Seat', original: 'Chair' }])));
  const other = { proof: 'f1', label: 'Detail' };
  assert.notEqual(planKey(make([chair, other], 'frames')), planKey(make([other, chair], 'frames')));
  assert.equal(validStudy(make([chair, table], 'frames').study), false);
});

test('all parts must resolve at their original revision including secondary parameters', () => {
  const group = make([{ proof: 'f1', label: '1/200 s' }, { proof: 'p0', label: 'Fixed aperture' }], 'settings');
  const item = JSON.parse(JSON.stringify(group));
  assert.equal(resolvePlanSource(item, card).preview, '/settings');
  for (const changes of [{ key_points: [] }, { source_version: 'changed' }, { created_at: 'reused' }, { depth: 'caption' }]) {
    assert.equal(resolvePlanSource(item, { ...card, ...changes }), undefined);
  }
  assert.equal(resolvePlanSource(make([{ proof: 'p0', label: 'Text' }]), card).preview, undefined);
});
