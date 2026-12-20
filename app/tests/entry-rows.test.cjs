// Match Metro's extensionless local imports while running the pure model in Node.
const { registerHooks } = require('node:module');
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('./') && /\/(entryRows|recallRows)\.ts$/.test(context.parentURL)) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  }
});
const { unifiedRows } = require('../src/lib/entryRows.ts');
const { personalMatches, remainingMatches } = require('../src/lib/recallRows.ts');
hooks.deregister();

const test = require('node:test');
const assert = require('node:assert/strict');
const { entryItem, studyItem, proofItem } = require('../src/lib/planSources.ts');
const desk = { id: 'desk', name: 'Wooden table', kind: 'product', t: '00:00', start_s: 0,
  description: 'Desk with rounded corners', fields: { size: '90 cm' }, source: 'video' };
const pose = { id: 'hand', name: 'Grip', kind: 'tip', t: '00:08', start_s: 8,
  description: 'Keep the camera steady.', fields: {}, source: 'video' };
const card = {
  id: 9, created_at: '2026-03-11', source_version: 'v1', title: 'Lighting test', status: 'done', depth: 'full',
  video: { duration: 17, author: 'Alice' }, entries: [desk, pose], collections: [{ name: 'Whole video' }],
  frames: [{ t: '00:00', start_s: 0, url: '/a', caption: 'Front view' }],
  key_points: [{ t: '00:08', start_s: 8, text: 'Memo' }],
};
const custom = {
  id: 'one', name: 'Frame 10', kind: 'inspiration', note: '留白 · 俯拍', author: 'Alice', times: ['00:00'],
  collections: ['Kitchen, blue'], savedAt: Date.parse('2026-05-01'), source: entryItem(card, desk),
};
const options = { query: '', order: 'auto', savedOnly: false };
const rows = (args = {}, list = [custom], cards = [card]) => unifiedRows(cards, list, { ...options, ...args });

test('video search surfaces personal notes independently and deduplicates only identical evidence', () => {
  const find = (query, folder) => personalMatches([card], [custom], query, 'auto', folder);
  const local = find('俯拍');
  assert.equal(local[0].saved.id, custom.id);
  assert.equal(find('留白', 'Travel').length, 0);
  assert.equal(find('Lighting test').length, 0);
  const other = { entry_id: pose.id, t: desk.t };
  const results = { ...card, matches: [{ entry_id: desk.id, t: desk.t }, other] };
  assert.deepEqual(remainingMatches([results], local)[0].matches, [other]);
  assert.equal(remainingMatches([{ ...results, source_version: 'new' }], local)[0].matches.length, 2);
  assert.equal(personalMatches([], [custom], '俯拍', 'auto')[0].card, undefined);
});

test('merged AI entry is displayed once, respects a personal type override and reverses on removal', () => {
  assert.equal(rows().length, 2);
  assert.equal(rows()[0].entry.id, 'desk');
  assert.equal(rows({ savedOnly: true })[0].saved.name, 'Frame 10');
  assert.equal(rows({ kind: 'item' }).length, 0);
  assert.equal(rows({ kind: 'skill' })[0].entry.id, 'hand');
  assert.equal(rows({ kind: 'item' }, [])[0].entry.name, 'Wooden table');
  const other = { ...card, id: 10, created_at: '2026-03-12' };
  assert.equal(rows({}, [custom], [card, other]).length, 4);
});

test('only explicitly filed entries appear in mixed collections, with normalized atomic names', () => {
  assert.deepEqual(rows({ collection: '  KITCHEN, BLUE  ' }).map(r => r.saved.id), ['one']);
  assert.equal(rows({ collection: 'Kitchen' }).length, 0);
  assert.equal(rows({ collection: 'Whole video' }).length, 0);
  assert.equal(rows({ collection: 'Kitchen, blue', kind: 'skill' }).length, 0);
});

test('search matches local notes, original info, collection, creator, type and exact stored parameters', () => {
  for (const query of ['俯拍', '留白 alice', 'Kitchen, blue', '９０ cm', 'WOODEN TABLE', 'rounded', 'inspiration']) {
    assert.deepEqual(rows({ query }).map(r => r.saved.id), ['one']);
  }
  assert.deepEqual(rows({ query: 'steady' }).map(r => r.entry.id), ['hand']);
  assert.equal(rows({ query: 'nothing' }).length, 0);
  assert.equal(rows({ query: 'fantasy', terms: ['', 'Grip'] })[0].entry.id, 'hand');
  const source = studyItem(card, { title: 'Exposure', kind: 'settings',
    lines: [{ label: '1/500 s', proof: 'f0' }, { label: 'f/1.8', proof: 'p0' }] });
  const params = { ...custom, source, kind: 'parameter' };
  assert.equal(rows({ query: 'f/1.8', kind: 'parameter' }, [params])[0].saved.id, 'one');
  assert.equal(rows({ query: '1/125' }, [params]).length, 0);
  // Secondary settings can point to a frame of a different shutter speed.
  assert.equal(rows({ query: 'Front view' }, [params]).length, 0);
});

test('changed or missing sources retain personal data but never attach a replacement card', () => {
  for (const change of [{ source_version: 'v2' }, { created_at: 'replaced' }, { entries: [] }, { status: 'failed' }]) {
    const result = rows({ savedOnly: true }, [custom], [{ ...card, ...change }]);
    assert.equal(result[0].saved.note, custom.note);
    assert.equal(result[0].card, undefined);
    assert.equal(result[0].entry, undefined);
  }
  assert.equal(rows({ savedOnly: true }, [custom], [])[0].card, undefined);
  assert.equal(rows({}, [custom], [{ ...card, source_version: 'v2' }]).length, 3);
});

test('two uses of the same frame survive, without hiding the AI entry at that second', () => {
  const source = proofItem(card, 'f0');
  const ref = { ...custom, source };
  const skill = { ...ref, id: 'two', kind: 'skill', name: 'Frame 2', savedAt: Date.parse('2026-04-01') };
  const list = [ref, skill];
  assert.equal(new Set(rows({}, list).map(r => r.key)).size, 4);
  assert.deepEqual(rows({ order: 'name', savedOnly: true }, list).map(r => r.saved.id), ['two', 'one']);
  assert.deepEqual(rows({ order: 'oldest', savedOnly: true }, list).map(r => r.saved.id), ['two', 'one']);
  assert.equal(rows({ order: 'time' }, list).at(-1).entry.id, 'hand');
  assert.equal(rows({ order: 'kind' }, list)[0].kind, 'inspiration');
});
