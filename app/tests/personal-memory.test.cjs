const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './suggestions' && context.parentURL.endsWith('/personalState.ts')) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { configure, emptyPersonal, learn, parsePersonal, personalView, rate } = require('../src/lib/personalState.ts');
hooks.deregister();

const day = 86_400_000;
const now = Date.UTC(2026, 11, 20);
const id = 'intent:Coffee:d00000af';
const start = { ...emptyPersonal(), learning: true };
const picked = learn(start, ['Coffee', 'Coffee', 'A private question'], 'save', now);

test('learning is off at first use and is separate from suggestions and explicit votes', () => {
  const first = parsePersonal(null);
  assert.equal(first.enabled, true);
  assert.equal(first.learning, false);
  assert.equal(learn(first, ['Coffee'], 'compare'), first);
  const vote = rate(first, id, 'intent', 'useful');
  assert.equal(rate(vote, id, 'intent', 'useful'), vote);
  assert.deepEqual(vote.useful, [id]);
  assert.deepEqual(vote.learned, []);
  const paused = configure(picked, { type: 'learning', value: false });
  assert.equal(learn(paused, ['Travel'], 'plan'), paused);
  assert.deepEqual(paused.learned, picked.learned);
  assert.equal(configure(start, { type: 'enabled', value: false }).learning, true);
});

test('one action counts once per topic, stronger signals add more and scores fade', () => {
  assert.deepEqual(personalView(picked, now).weights, { Coffee: 1 });
  const data = learn(picked, ['Travel'], 'plan', now);
  const scores = personalView(data, now).weights;
  assert.ok(scores.Travel > scores.Coffee);
  assert.equal(personalView(data, now + 14 * day).weights.Travel, scores.Travel / 2);
  const again = learn(data, ['Travel'], 'plan', now + 14 * day);
  assert.equal(personalView(again, now + 14 * day).weights.Travel, 3);
  const fresh = parsePersonal(JSON.stringify(again), now + 90 * day);
  assert.deepEqual(fresh.learned.map(entry => entry.topic), ['Travel']);
});

test('a pin replaces the learned preference and forget removes its score', () => {
  const pinned = configure(picked, { type: 'pin', topic: 'Coffee' });
  assert.deepEqual(pinned.learned, []);
  assert.equal(learn(pinned, ['Coffee'], 'useful'), pinned);
  assert.equal(personalView(pinned, now + 365 * day).weights.Coffee, 5);
  for (const old of [pinned, picked]) {
    assert.deepEqual(personalView(configure(old, { type: 'forget', topic: 'Coffee' }), now).weights, {});
  }
});

test('temporary hides expire, muted kinds stay muted until unmuted, feedback can be reset independently', () => {
  const later = rate(picked, id, 'intent', 'later', now);
  assert.equal(later.hidden[id], now + day);
  assert.deepEqual(rate(later, id, 'intent', 'undo'), picked);
  assert.deepEqual(parsePersonal(JSON.stringify(later), now + day), picked);
  const hidden = rate(picked, id, 'intent', 'dismiss', now);
  assert.equal(hidden.hidden[id], now + 30 * day);
  const muted = rate(hidden, id, 'intent', 'mute');
  assert.deepEqual(muted.muted, ['intent']);
  assert.deepEqual(configure(muted, { type: 'unmute', kind: 'intent' }), hidden);
  const vote = rate(muted, 'related:Home design:1feae431', 'related', 'useful');
  assert.deepEqual(configure(vote, { type: 'resetFeedback' }), picked);
  const off = configure(vote, { type: 'enabled', value: false });
  assert.deepEqual(configure(off, { type: 'clear' }), { ...emptyPersonal(), enabled: false });
});

test('raw user text, arbitrary tags, malformed votes and extra fields never become memory', () => {
  const hostile = { ...picked, query: 'private', pinned: ['private'], muted: ['private'],
    learned: [{ ...picked.learned[0], title: 'private' }, { topic: 'private' }],
    useful: ['intent:private:00000000'], hidden: { private: now + day } };
  assert.deepEqual(parsePersonal(JSON.stringify(hostile), now), picked);
  assert.doesNotMatch(JSON.stringify(picked), /private/);
  assert.throws(() => configure(start, { type: 'pin', topic: 'private' }));
  assert.throws(() => rate(start, id, 'related', 'mute'));
  assert.throws(() => rate(start, 'related:Coffee:private', 'related', 'dismiss'));
  assert.throws(() => parsePersonal('{"learning":"true"}'));
});
