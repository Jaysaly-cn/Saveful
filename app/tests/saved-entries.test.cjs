const test = require('node:test');
const assert = require('node:assert/strict');
const { planKey, studyItem, resolvePlanSource, validStudy } = require('../src/lib/planSources.ts');
const { brief, collectionNames, inferType, loadEntries, savedKey } = require('../src/lib/savedEntries.ts');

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

const scope = 'saveful.plans.v1:["http://localhost","demo"]';
const legacy = 'saveful.studio.v1:' + scope;
const old = [
  { id: 'ref', kind: 'reference', name: 'Overhead', author: 'A', projects: [' Spring ', 'spring', 'Coffee, tea'],
    note: '俯拍', source: make([table]), times: ['00:00'] },
  { id: 'skill', kind: 'skill', name: 'Tutorial', author: 'A', projects: ['Spring'],
    note: 'Side lighting', source: make([table]), times: ['00:00'] },
];
function storage() {
  const data = new Map([[legacy, JSON.stringify(old)]]);
  return {
    data, getItem: async key => data.get(key) ?? null, setItem: async (key, value) => data.set(key, value),
  };
}

test('migration retains both purposes, exact sources, private notes and atomic collection names', async () => {
  const db = storage();
  const migrated = await loadEntries(db, scope, validStudy);
  assert.equal(migrated.length, 2);
  assert.deepEqual(migrated.map(a => a.kind), ['inspiration', 'skill']);
  assert.deepEqual(migrated.map(a => a.note), ['俯拍', 'Side lighting']);
  assert.deepEqual(migrated[0].collections, ['Spring', 'Coffee, tea']);
  assert.ok(migrated[0].savedAt > migrated[1].savedAt);
  assert.deepEqual(migrated[1].source, old[1].source);
  assert.deepEqual(await loadEntries(db, scope, validStudy), migrated);
  assert.equal(db.data.get(legacy), JSON.stringify(old));
  const text = brief(migrated.slice(0, 1), 'Coffee, tea');
  assert.match(text, /My notes · 俯拍/);
  assert.match(text, /Source · A · Studio shoot/);
  assert.match(text, /00:00 · Table/);
  assert.doesNotMatch(text, /Side lighting|Spring/);
});

test('removed entries never return on a later launch, including empty state', async () => {
  const db = storage();
  const records = await loadEntries(db, scope, validStudy);
  await db.setItem(savedKey(scope), JSON.stringify(records.slice(1)));
  assert.deepEqual(await loadEntries(db, scope, validStudy), records.slice(1));
  await db.setItem(savedKey(scope), '[]');
  assert.deepEqual(await loadEntries(db, scope, validStudy), []);
  assert.equal(db.data.get(legacy), JSON.stringify(old));
});

test('reading another account or server never picks up old data', async () => {
  const db = storage();
  for (const another of [scope.replace('demo', 'other'), scope.replace('localhost', 'remote')]) {
    assert.deepEqual(await loadEntries(db, another, validStudy), []);
  }
  assert.equal(db.data.size, 1);
});

test('migration does not overwrite corrupt data, and retries when storage recovers', async () => {
  const db = storage();
  await assert.rejects(loadEntries({ ...db, setItem: async () => { throw Error('quota'); } }, scope, validStudy));
  assert.equal(db.data.size, 1);
  assert.equal(db.data.get(legacy), JSON.stringify(old));
  assert.equal((await loadEntries(db, scope, validStudy)).length, 2);
  db.data.set(savedKey(scope), '{}');
  await assert.rejects(loadEntries(db, scope, validStudy));
  assert.equal(db.data.get(savedKey(scope)), '{}');
  db.data.delete(savedKey(scope));
  db.data.set(legacy, JSON.stringify([...old, { id: 'broken' }]));
  await assert.rejects(loadEntries(db, scope, validStudy));
  assert.equal(db.data.has(savedKey(scope)), false);
});

test('AI entries, proofs, and study groups map to the shared types', async () => {
  assert.deepEqual(collectionNames(['Coffee, tea', 'coffee, tea', '  ', ' 摄影，构图 ']), ['Coffee, tea', '摄影，构图']);
  const db = storage();
  const source = { ...make([chair]), kind: 'tip', entryId: 'highlight' };
  delete source.study;
  const record = { id: 'new', kind: 'knowledge', name: 'Tips', source, collections: [], times: [], author: '', note: 'My note', savedAt: 42 };
  await db.setItem(savedKey(scope), JSON.stringify([record]));
  assert.deepEqual(await loadEntries(db, scope, validStudy), [record]);
  for (const [key, value] of Object.entries({ tip: 'skill', recipe: 'skill', author: 'item', point: 'knowledge',
    frame: 'inspiration', frames: 'inspiration', settings: 'parameter', objects: 'item' })) {
    assert.equal(inferType({ kind: key }), value);
  }
});
