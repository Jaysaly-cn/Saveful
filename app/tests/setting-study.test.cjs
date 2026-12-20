const test = require('node:test');
const assert = require('node:assert/strict');
const {
  settingRows, settingPick, initialSetting, recommendSettings, hasSettings,
} = require('../src/lib/settingStudy.ts');

const frame = (s, caption, reading) => ({
  start_s: s, t: '00:' + String(s).padStart(2, '0'), caption, reading, url: 'preview/' + s + '.jpg',
});
const card = {
  title: 'Camera settings', status: 'done', depth: 'full', video: { duration: 13 },
  frames: [
    frame(0, 'A camera body, no parameters visible.'),
    frame(1, 'Manual mode at 1/500s and f/1.8.'),
    frame(3, 'Shutter speed changing between 1/500 and 1/125 with aperture fixed at F1.8', '1/320 s · f/1.8'),
    frame(5, 'Shutter speed set to 1/200s outdoors.'),
    frame(10, 'Shutter speed lowered to 1/125s at f/1.8'),
  ],
  key_points: [{ t: '00:03', start_s: 3, text: 'Adjust shutter speed from 1/500 down to 1/125.' }],
};

test('camera table reads four individual shutter values and preserves independent condition evidence', () => {
  assert.equal(recommendSettings(card), true);
  const rows = settingRows(card);
  assert.deepEqual(rows.map(r => r.main.value), ['1/500 s', '1/320 s', '1/200 s', '1/125 s']);
  assert.deepEqual(rows.map(r => r.main.source.time), ['00:01', '00:03', '00:05', '00:10']);
  const pick = settingPick(rows[2]);
  assert.deepEqual(pick.lines, [
    { label: 'Shutter · 1/200 s', proof: 'f3' }, { label: 'Aperture · f/1.8', proof: 'f2' },
  ]);
  assert.equal(initialSetting(rows, pick), 2);
  assert.equal(initialSetting(rows, { ...pick, lines: [pick.lines[0]] }), -1);
  assert.equal(initialSetting(rows.slice(0, 2), pick), -1);
});

test('a range cannot stand in for a single frame and changing apertures do not propagate', () => {
  const copy = structuredClone(card);
  delete copy.frames[2].reading;
  assert.deepEqual(settingRows(copy).map(r => r.main.value), ['1/500 s', '1/200 s', '1/125 s']);
  copy.frames[4].caption = 'Shutter speed lowered to 1/125s at f/2.8';
  assert.deepEqual(settingRows(copy).find(r => r.main.value === '1/200 s').conditions, []);
});

test('a text-only style recommendation stays together, without borrowing a frame or displacing Compare', () => {
  const review = { ...card, title: 'Phone review', tool: 'compare', frames: [frame(3, 'Phone screen')],
    key_points: [{ t: '00:03', start_s: 3, text: 'Use Photographic Styles with Tone 20, Color -28 and Palette 80.' }] };
  const [row] = settingRows(review);
  assert.equal(row.main.source.image, undefined);
  assert.deepEqual(settingPick(row).lines.map(l => l.label), ['Tone · 20', 'Color · -28', 'Palette · 80']);
  assert.ok(settingPick(row).lines.every(l => l.proof === 'p0'));
  assert.equal(recommendSettings(review), false);
});

test('unreadable camera, sensor sizes, caption-only and out-of-bounds evidence are excluded', () => {
  assert.equal(hasSettings({ ...card, frames: [
    frame(1, 'Photographer raises camera in desert.'),
    frame(2, 'Camera tripod has a 1/4-inch mounting thread.'),
    frame(4, 'Camera has a 1/1.3-inch sensor.'),
    frame(15, 'Shutter 1/400 s.'),
  ] }), false);
  assert.equal(hasSettings({ ...card, depth: 'caption' }), false);
  assert.equal(hasSettings({ ...card, title_only: true }), false);
});

test('Chinese settings retain their own units and timestamps', () => {
  const rows = settingRows({ ...card, title: '相机设置', key_points: [],
    frames: [frame(2, '快门 1/60 秒，光圈 f/2.8，感光度 400，白平衡 5300K。')] });
  assert.deepEqual(settingPick(rows[0]).lines.map(l => l.label),
    ['Shutter · 1/60 s', 'Aperture · f/2.8', 'ISO · 400', 'White balance · 5300 K']);
});
