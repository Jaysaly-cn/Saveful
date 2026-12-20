const test = require('node:test');
const assert = require('node:assert/strict');
const { initialStudy, studySource } = require('../src/lib/study.ts');
const { choosePair, framePick } = require('../src/lib/frameStudy.ts');
const { objectPick, restoreObjects } = require('../src/lib/objectStudy.ts');
const { initialSetting, settingPick } = require('../src/lib/settingStudy.ts');

const card = { id: 75, created_at: 'first', source_version: 'one' };
const draftOf = pick => ({ ...pick, forSource: studySource(card) });

test('a draft never overrides an explicit saved source or crosses tools, revisions or reused IDs', () => {
  const draft = draftOf({ kind: 'objects', title: 'Prop', lines: [{ proof: 'f0', label: 'Prop' }] });
  const saved = { kind: 'objects', title: 'Bag', lines: [{ proof: 'f0', label: 'Bag' }] };
  assert.equal(initialStudy(card, 'objects', saved, draft), saved);
  assert.equal(initialStudy(card, 'frames', undefined, draft), undefined);
  for (const change of [{ id: 76 }, { created_at: 'new' }, { source_version: 'two' }]) {
    assert.equal(initialStudy({ ...card, ...change }, 'objects', undefined, draft), undefined);
  }
});

test('a same-frame object draft restores a rename and clearing it does not reselect anything', () => {
  const items = [{ proof: 'f0', label: 'Pink handbag' }, { proof: 'f0', label: 'Yellow backdrop' }];
  const renamed = { 0: 'My prop' };
  const draft = draftOf(objectPick(items, new Set([0, 1]), renamed));
  const result = restoreObjects(items, initialStudy(card, 'objects', undefined, draft));
  assert.deepEqual([...result.selected], [0, 1]);
  assert.equal(result.names[0], 'My prop');
  const cleared = draftOf(objectPick(items, new Set(), result.names));
  assert.equal(restoreObjects(items, initialStudy(card, 'objects', undefined, cleared)).selected.size, 0);
});

test('swapped frames and a specific camera setting survive separate draft round trips', () => {
  const frames = ['00:02', '00:11'].map((t, i) => ({ proof: 'f' + i, frame: { t }, label: t }));
  const settings = ['1/500 s', '1/320 s', '1/200 s', '1/125 s'].map((value, i) => ({
    main: { name: 'Shutter', value, source: { proof: 'f' + i } },
    conditions: [{ name: 'Aperture', value: 'f/1.8', source: { proof: 'f1' } }],
  }));
  const pair = draftOf(framePick([frames[1], frames[0]]));
  const reading = draftOf(settingPick(settings[2]));
  assert.deepEqual(choosePair(frames, initialStudy(card, 'frames', undefined, pair)), [frames[1], frames[0]]);
  assert.equal(initialSetting(settings, initialStudy(card, 'settings', undefined, reading)), 2);
});
