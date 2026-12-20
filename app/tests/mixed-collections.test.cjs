const test = require('node:test');
const assert = require('node:assert/strict');
const { mixedCollections, collectionCounts, videoCollectionId, videoFolderNames } = require('../src/lib/mixedCollections.ts');

const remote = [{ id: 4, name: 'Light, Color', count: 2, rule: 'Read only' },
  { id: 5, name: 'Travel', count: 1 }, { id: 7, name: 'Empty', count: 0 }];
const saved = [
  { collections: [' LIGHT, Color ', 'light, color', '', ' 学习 ', ' Local '] },
  { collections: ['local', 'Empty'] }, { collections: [] },
];

test('collapses equivalent names and counts each source independently', () => {
  const original = JSON.stringify([remote, saved]);
  const groups = mixedCollections(remote, saved);
  assert.deepEqual(groups, [
    { id: 4, name: 'Light, Color', videos: 2, entries: 1 },
    { id: 5, name: 'Travel', videos: 1, entries: 0 },
    { id: 7, name: 'Empty', videos: 0, entries: 1 },
    { name: '学习', videos: 0, entries: 1 },
    { name: 'Local', videos: 0, entries: 2 },
  ]);
  assert.equal(collectionCounts(groups[0]), '2 videos · 1 entry');
  assert.equal(collectionCounts(groups[1]), '1 video · 0 entries');
  assert.equal(JSON.stringify([remote, saved]), original);
});

test('local-only folder has no remote lookup until an explicit video save', () => {
  assert.equal(videoCollectionId('local', remote), undefined);
  const updated = [...remote, { id: 8, name: 'LOCAL', count: 1 }];
  assert.equal(videoCollectionId(' Local ', updated), 8);
  const all = mixedCollections(updated, saved);
  assert.equal(all.length, 5);
  assert.deepEqual(all.find(g => g.id === 8), { id: 8, name: 'LOCAL', videos: 1, entries: 2 });
  assert.equal(videoCollectionId('Local', [{ id: 8, name: 'Different user' }]), undefined);
});

test('video editing files only checked names and preserves punctuation and canonical casing', () => {
  const groups = mixedCollections(remote, saved);
  assert.deepEqual(videoFolderNames(['  light, color ', 'LIGHT, COLOR', 'Local', 'New', '  '], groups),
    ['Light, Color', 'Local', 'New']);
  assert.deepEqual(videoFolderNames([], groups), []);
  assert.deepEqual(videoFolderNames(['  新建, group ', '新建, Group', '旅行'], groups), ['新建, group', '旅行']);
});
