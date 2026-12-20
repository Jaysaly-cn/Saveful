const test = require('node:test');
const assert = require('node:assert/strict');
const { saveStatus, importOutcome, imageCandidates } = require('../src/lib/saveStatus.ts');

const card = {
  status: 'done', depth: 'full', video: { platform: 'web' },
  frames: [], entries: [], key_points: [{ text: 'Clear badges', t: '04:53', start_s: 293 }],
};

test('save and analysis states beat leftover evidence during retries', () => {
  const expected = {
    imported: 'saved', queued: 'processing', fetching: 'processing', analyzing: 'processing',
    failed: 'failed', partial: 'caption', done: 'timed',
  };
  for (const [status, kind] of Object.entries(expected)) {
    assert.equal(saveStatus({ ...card, status }).kind, kind);
  }
  const upload = { ...card, status: 'failed', video: { platform: 'upload' } };
  assert.match(saveStatus(upload).detail, /choose the video file again/i);
  assert.doesNotMatch(saveStatus(upload).detail, /retry/i);
});

test('title and caption cannot promise timed results, even with stale timestamps', () => {
  assert.equal(saveStatus({ ...card, depth: 'caption' }).kind, 'caption');
  assert.equal(saveStatus({ ...card, depth: 'caption', status: 'partial', title_only: true }).kind, 'title');
  assert.equal(saveStatus({ ...card, depth: null }).kind, 'notes');
});

test('any valid timed source suffices, including a text-only point or a frame at zero', () => {
  const empty = { ...card, key_points: [] };
  assert.equal(saveStatus(card).kind, 'timed');
  assert.equal(saveStatus(empty).kind, 'notes');
  assert.equal(saveStatus({ ...empty, frames: [{ t: '00:00', start_s: 0, url: '/f.jpg' }] }).kind, 'timed');
  const entry = { t: '1:00:02', start_s: 3602.4, source: 'video', name: 'First example' };
  assert.equal(saveStatus({ ...empty, entries: [entry] }).kind, 'timed');
  assert.equal(saveStatus({ ...empty, entries: [{ ...entry, source: 'summary' }] }).kind, 'notes');
  for (const [t, start_s] of [['00:30', null], ['00:00', -1], ['00:03', 5], ['00:60', 60], [null, 0]]) {
    assert.equal(saveStatus({ ...empty, key_points: [{ text: 'Note', t, start_s }] }).kind, 'notes');
  }
});

test('count completed batches only after duplicate removal, never as individual saves', () => {
  const job = { state: 'done', added: 1, skipped: 2, unsupported: 1 };
  assert.equal(importOutcome(job), 'batch_saved');
  for (const state of ['running', 'saving']) assert.equal(importOutcome({ ...job, state }), undefined);
  assert.equal(importOutcome({ ...job, state: 'failed' }), 'import_failed');
  assert.equal(importOutcome({ ...job, added: 0 }), 'import_failed');
  assert.equal(importOutcome({ ...job, added: 0, unsupported: 0 }), undefined);
});

test('a missing frame never uses a cover or another proof at the same second', () => {
  const item = { ...card, video: { thumbnail_url: '/cover' },
    frames: [{ t: '00:02', url: '/desk' }, { t: '00:02', url: '/chair' }] };
  assert.deepEqual(imageCandidates(item, '/chair', '00:02'), ['/chair']);
  assert.deepEqual(imageCandidates(item, null, '00:02').filter(Boolean), []);
  assert.deepEqual(imageCandidates({ ...item, depth: 'caption' }, '/desk', '00:02'), []);
  assert.deepEqual(imageCandidates(item).filter(Boolean), ['/desk', '/cover', '/chair']);
});
