const test = require('node:test');
const assert = require('node:assert/strict');
const { videoMoments, filterMoments, sourceChanged } = require('../src/lib/videoMoments.ts');
const card = {
  source_version: 'v2', guide: { version: 'steps2' },
  key_points: [{ t: null, text: 'A note' }, { t:'00:16', start_s:16, text:'Blackberries 黑莓' },
    { t:'04:53', start_s:293, text:'Two-finger gesture · 双指清空角标' }],
  frames: [{ t:'00:17', start_s:17, caption:'Blackberries' }, { t:'00:16', start_s:16.2, caption:'' }],
};
test('moments preserve proof identity, ordering and separate point and frame times', () => {
  const rows = videoMoments(card);
  assert.deepEqual(rows.map(r => r.proof), ['p1','f1','f0','p2']);
  assert.equal(rows[0].frame, undefined);
  assert.equal(rows[1].text, 'Frame at 00:16');
  assert.deepEqual(filterMoments(rows, 'BLACKBERRIES').map(r => r.time), ['00:16','00:17']);
  assert.deepEqual(filterMoments(rows, '０４：５３ 双指').map(r => r.proof), ['p2']);
  assert.deepEqual(videoMoments({ ...card, depth:'caption' }), []);
  assert.deepEqual(videoMoments({ ...card, title_only:true }), []);
});
test('guide and video links validate the correct version before opening', () => {
  assert.equal(sourceChanged(card, 'steps2','1'), false);
  assert.equal(sourceChanged(card, 'steps1','1'), true);
  assert.equal(sourceChanged(card, 'v2','1'), true);
  assert.equal(sourceChanged(card, 'v2'), false);
  assert.equal(sourceChanged(card, 'v1'), true);
  assert.equal(sourceChanged({ ...card, guide: undefined }, undefined, '1'), true);
});
