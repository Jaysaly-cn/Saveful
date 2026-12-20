const test = require('node:test');
const assert = require('node:assert/strict');
const { objectCandidates, objectPick, restoreObjects, hasObjects, recommendObjects } = require('../src/lib/objectStudy.ts');

function scene(captions) {
  return {
    depth: 'full', status: 'done', type: 'other', title: 'Studio setup', video: { duration: 20 },
    frames: captions.map((caption, i) => ({ caption, url: '/frame' + i, t: '00:0' + i, start_s: i })),
    key_points: [],
  };
}

test('same-frame objects have independent names and selection even with identical edits', () => {
  const card = scene(['DSLR camera aimed at a pink handbag against a yellow curved studio backdrop.',
    'The photographer raises the camera to eye level.']);
  assert.equal(recommendObjects(card), true);
  const rows = objectCandidates(card);
  assert.deepEqual(rows.map(row => row.label), ['DSLR camera', 'Pink handbag', 'Yellow curved studio backdrop']);
  const pick = objectPick(rows, new Set([1, 2]), { 1: 'Props', 2: 'Props' });
  assert.deepEqual(pick.lines, [
    { proof: 'f0', label: 'Props', original: 'Pink handbag' },
    { proof: 'f0', label: 'Props', original: 'Yellow curved studio backdrop' },
  ]);
  const restored = restoreObjects(rows, pick);
  assert.deepEqual(restored.selected, new Set([1, 2]));
  assert.deepEqual(restored.names, { 1: 'Props', 2: 'Props' });
  assert.equal(restoreObjects(rows, { ...pick, lines: [{ ...pick.lines[0], proof: 'f1' }] }).selected.size, 0);
});

test('same-frame furniture stays distinct, duplicate descriptions are merged and timestamps kept', () => {
  const card = scene(['Low Wooden Table and Curved Chairs', 'A wooden table and curved chairs.', 'Arched Desk Lamp']);
  const rows = objectCandidates(card);
  assert.deepEqual(rows.map(r => [r.label, r.proof]), [
    ['Low Wooden Table', 'f0'], ['Curved Chairs', 'f0'], ['Arched Desk Lamp', 'f2'],
  ]);
  assert.deepEqual(objectPick(rows, new Set([1]), {}).lines, [{ label: 'Curved Chairs', proof: 'f0' }]);
  const colors = objectCandidates(scene(['A red chair and a blue chair next to a lamp.']));
  assert.deepEqual(colors.map(row => row.label), ['Red chair', 'Blue chair', 'Lamp']);
});

test('Chinese phrases keep source text and a key point never borrows an image', () => {
  const card = scene(['黄色背景布旁有一只粉色手袋。']);
  card.key_points = [{ t: '00:00', start_s: 0, text: '打开柔光箱。没有反光板。' }];
  const rows = objectCandidates(card);
  assert.deepEqual(rows.map(r => [r.label, r.proof]), [['黄色背景布', 'f0'], ['粉色手袋', 'f0'], ['柔光箱', 'p0']]);
  assert.equal(rows[2].image, undefined);
  assert.equal(rows[2].text, card.key_points[0].text);
});

test('no objects inferred from title, invalid evidence, camera movement, or negated phrases', () => {
  const card = scene(['Camera pans across the scene. No tripod or softbox visible.', 'A black lens.']);
  card.title = 'Camera gear and desk lamps';
  card.frames[1].url = '';
  card.key_points = [{ t: null, start_s: null, text: 'A tripod' }, { t: '00:20', start_s: 20, text: 'A lamp' }];
  assert.equal(hasObjects(card), false);
  assert.equal(recommendObjects(card), false);
  const valid = scene(['A lamp and a chair.']);
  assert.equal(hasObjects({ ...valid, depth: 'caption' }), false);
  assert.equal(hasObjects({ ...valid, title_only: true }), false);
  assert.equal(recommendObjects({ ...valid, tool: 'compare' }), false);
  assert.equal(recommendObjects({ ...valid, guide: {} }), false);
});

test('a bed of coffee beans is not furniture', () => {
  const objects = objectCandidates(scene(['A white mug on a bed of roasted coffee beans.']));
  assert.deepEqual(objects.map(o => o.label), ['White mug']);
});
