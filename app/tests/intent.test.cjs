const test = require('node:test');
const assert = require('node:assert/strict');
const hooks = require('node:module').registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith('./') && context.parentURL.endsWith('/intent.ts') ? specifier + '.ts' : specifier, context);
  },
});
const { selectPurpose } = require('../src/lib/intent.ts');
hooks.deregister();

const frame = (s, caption) => ({ start_s: s, t: '00:' + String(s).padStart(2, '0'), url: '/image/' + s, caption });
const card = {
  status: 'done', depth: 'full', source_version: 'a', tool: 'replay', type: 'other',
  title: 'Studio setup', summary: '', video: { duration: 70 }, open_url: 'https://example.org/v',
  entries: [], key_points: [], frames: [frame(3, 'Yellow backdrop and pink handbag'), frame(9, 'Different view')],
};
const phone = {
  ...card, type: 'product', tool: 'compare', title: 'Phone review', video: { duration: 1200 },
  key_points: [{ t: '18:29', start_s: 1109, text: 'Photographic styles: tone 20, color −28, palette 80' },
    { t: '04:53', start_s: 293, text: 'A two-finger gesture clears badges · 双指清空角标' }],
  entries: [{ id: 'tip', kind: 'tip', name: 'Two-finger badge clear', fields: { original_name: '双指清空角标' },
    t: '04:53', start_s: 293, source: 'video' }],
};
const guide = {
  ...card, tool: 'guide', key_points: [{ t: '00:03', text: 'Place ingredients', start_s: 3 },
    { t: '00:08', text: 'Serve', start_s: 8 }],
  guide: { version: 'safe', steps: [{ point_index: 0, frame_index: 0 }, { point_index: 1, frame_index: 1 }] },
};
const select = (text, target = card, input) => selectPurpose(target, { text, ...input });

test('manual and per-video defaults outrank resume and previous intent without creating evidence', () => {
  assert.equal(select('', guide).primary, 'guide');
  assert.equal(select('道具', guide, { resume: true }).primary, 'guide');
  const pinned = select('道具', guide, { resume: true, pinned: 'frames' });
  assert.equal(pinned.primary, 'frames');
  assert.equal(pinned.secondary, 'guide');
  assert.equal(select('道具', guide, { resume: true, pinned: 'frames', manual: 'frame' }).primary, 'frame');
  assert.equal(select('最后摆盘', guide).proof, 'f1');
  assert.equal(select('', card).primary, 'objects');
  assert.equal(select('想跟做', card, { pinned: 'guide' }).unmet, true);
  assert.equal(select('想跟做', { ...guide, guide: { ...guide.guide, version: '' } }).unmet, true);
});

test('equal and ordered purposes, English frame comparisons and negations', () => {
  const both = select('想选道具，也想对照构图');
  assert.deepEqual([both.primary, both.secondary, both.choice], ['objects', 'frames', true]);
  const sequence = select('先挑布景，再对照角度');
  assert.deepEqual([sequence.primary, sequence.secondary, sequence.choice], ['objects', 'frames', false]);
  assert.equal(select('compare frames').primary, 'frames');
  assert.equal(select('Camera settings, not a buying comparison', phone, { preset: 'compare' }).primary, 'settings');
  const one = select('不要选机，只想记摄影风格参数', phone);
  assert.deepEqual([one.primary, one.proof, one.secondary], ['settings', 'p0', undefined]);
  assert(one.options.includes('compare'));
  assert.equal(select('比较手机，不用摄影参数', phone).primary, 'compare');
  assert.equal(select('双指和买哪款', phone).choice, true);
  assert.equal(select('买哪款，同时保存双指清角标', phone, { manual: 'moments' }).proof, 'entry:tip');
});

test('specific text and frame proofs never substitute adjacent images', () => {
  assert.equal(select('我只想学双指清角标', phone).proof, 'entry:tip');
  assert.equal(select('04:53', phone).proof, 'entry:tip');
  assert.equal(select('查看 04:53 画面', phone).unmet, true);
  assert.equal(select('查看 00:09 画面', phone).proof, 'f1');
  const one = select('compare frames', { ...card, frames: [card.frames[0], card.frames[0]] });
  assert(one.gap);
  assert.equal(one.primary, 'frame');
  assert.equal(one.options.includes('frames'), false);
});

test('check a requested setting in its own group and preserve original proof indices', () => {
  const settings = { ...card, title: 'Camera', frames: [frame(1, 'Lens'),
    { ...frame(3, 'Camera exposure'), reading: '1/320 s · f/1.8' }, frame(5, 'Shutter 1/200s · f/2.8')] };
  assert.equal(select('1/320 秒快门', settings).proof, 'f1');
  assert.equal(select('1/200 s', settings).proof, 'f2');
  for (const query of ['1/60 秒', 'ISO 800', 'f/4', '1/320s f/2.8']) {
    const result = select(query, settings);
    assert(result.unmet, query);
    assert(!result.needsHint && !result.proof);
  }
  const partial = select('想要机位构图以及灯光功率');
  assert(partial.gap && !partial.unmet);
  assert.equal(partial.primary, 'frame');
  assert(select('要配方克数', guide).unmet);
  assert(select('列出家具物件', { ...card, frames: [frame(0, 'Coffee mug on a bed of coffee beans')] }).unmet);
});

test('model suggestions can resolve vague language only against current evidence', () => {
  const hint = { mode: 'ai', source_version: 'a', ranked: ['frame'], excluded: [], proof: 'f1' };
  assert(select('抽空看看').needsHint);
  assert.equal(select('抽空看看', card, { hint }).proof, 'f1');
  for (const invalid of [{ source_version: 'b' }, { proof: 'f99' }, { proof: 'p0' }, { ranked: ['guide'] }]) {
    const result = select('抽空看看', card, { hint: { ...hint, ...invalid } });
    assert(!result.explicit && !result.proof);
  }
  assert.equal(select('先看道具', card, { hint }).primary, 'objects');
  assert(select('给我步骤', card, { hint }).unmet);
  assert.equal(select('抽空看看', card, { hint, manual: 'objects' }).primary, 'objects');
  assert.equal(select('', card, { hint }).primary, 'objects');
});

test('unavailable inputs cannot promote old tools or send private instructions for inference', () => {
  for (const patch of [{ title_only: true }, { status: 'imported' }, { source_version: '' },
    { status: 'failed' }, { depth: 'caption' }]) {
    const result = select('follow along', { ...guide, ...patch }, { manual: 'guide' });
    assert(!result.options.includes('guide') && !result.options.includes('objects'));
    assert(!result.needsHint && result.unmet);
  }
});
