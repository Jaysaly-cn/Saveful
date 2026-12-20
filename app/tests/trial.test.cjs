const test = require('node:test');
const assert = require('node:assert/strict');
const { addEvent, inTrial, trialSummary } = require('../src/lib/trialState.ts');

const day = n => new Date(2026, 11, 17 + n, 23, 50);
const start = { enabled: true, days: [] };
const a = { id: 7, created_at: 'new', title: 'private', instruction: 'private' };
const b = { id: 7, created_at: 'recycled' };
const saved = addEvent(start, 'saved', a, day(0));
const found = addEvent(saved, 'found', a, day(0));

test('consent gates diary, repeat receipt, samples, batches and same-ID replacement do not create uses', () => {
  const off = { ...start, enabled: false };
  assert.equal(addEvent(off, 'import_failed'), off);
  assert.equal(addEvent(off, 'saved', a), off);
  assert.equal(addEvent(start, 'guide_step', a), start);
  assert.equal(addEvent(saved, 'saved', a), saved);
  assert.equal(addEvent(found, 'plan_step', b), found);
  assert.equal(inTrial(found, b), false);
  assert.equal(JSON.stringify(found).includes('private'), false);
  assert.equal(trialSummary(addEvent(saved, 'batch_saved')).useDays, 0);
});

test('a repeated save must predate the return day, and the 7-day window starts at first use', () => {
  const summary = (evt, n) => trialSummary(addEvent(found, evt, a, day(n)));
  assert.equal(summary('timed', 1).repeat, false);
  assert.equal(summary('failed', 1).repeat, false);
  assert.equal(summary('guide_step', 0).repeat, false);
  assert.equal(summary('found', 1).repeat, true);
  assert.equal(summary('guide_step', 7).repeat, true);
  assert.equal(summary('plan_step', 8).repeat, false);
  const extra = addEvent(found, 'saved', b, day(2));
  assert.equal(trialSummary(addEvent(extra, 'plan_step', b, day(2))).repeat, false);
  assert.equal(trialSummary(addEvent(extra, 'plan_step', b, day(3))).repeat, true);
});

test('failed attempts count individually without confirming a save', () => {
  const failed = addEvent(addEvent(start, 'import_failed'), 'import_failed');
  assert.equal(trialSummary(failed).failed, 2);
  assert.equal(trialSummary(failed).saved, 0);
});
