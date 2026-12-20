const test = require('node:test');
const assert = require('node:assert/strict');
const { topicsFor, rankSuggestions, SUGGESTION_TOPICS } = require('../src/lib/suggestions.ts');
const now = Date.UTC(2026, 8, 2, 12);
const hour = 3_600_000;
const entry = (name, start_s = 2, id = 'e') => ({
  source: 'video', id, start_s, name, t: '00:' + String(start_s).padStart(2, '0'),
});
const card = (id, title, type = 'recipe', hours = 1, extra = {}) => ({
  id, title, type, status: 'done', depth: 'full', source_version: 'rev1',
  created_at: new Date(now - hours * hour).toISOString(), video: { duration: 8, source_url: 'https://example.org/v/' + id },
  tags: [], entries: [entry(title)], ...extra,
});
const latte = card(1, 'Honey cinnamon latte');
const oat = card(2, '燕麦拿铁');
const photos = card(3, 'Coffee flat lay photography', 'knowledge');
const scene = card(4, 'Coffee beans', 'other', 24, { tags: ['flatlay', 'coffee beans'] });
const compare = rows => rankSuggestions(rows, {}, now).filter(s => s.kind === 'intent');
const ids = suggestion => suggestion.cards.map(c => c.id);

test('topic vocabulary is fixed, bilingual and based on the subject, not the prop or user text', () => {
  assert.deepEqual(topicsFor(photos), ['Photography']);
  assert.deepEqual(topicsFor(scene), ['Photography']);
  assert.deepEqual(topicsFor(card(8, '智能手机评测 · 人像摄影', 'product')), ['Smartphones']);
  assert.deepEqual(topicsFor(card(9, 'Woman texting on a smartphone', 'other')), []);
  assert.deepEqual(topicsFor(card(9, '光圈与快门', 'knowledge', 2, { tags: ['相机参数'] })), ['Photography']);
  assert.deepEqual(topicsFor(card(10, 'Yoga practice', 'workout', 1,
    { instruction: 'phone reviews', custom_answer: 'coffee', tags: ['fitness'] })), ['Yoga']);
  for (const c of [photos, scene, latte, oat]) assert.ok(topicsFor(c).every(t => SUGGESTION_TOPICS.includes(t)));
});

test('recent comparisons select actual sources, never title-only, unversioned or broken ones', () => {
  assert.deepEqual(rankSuggestions([], {}, now), []);
  assert.deepEqual(rankSuggestions([latte], {}, now), []);
  const [first] = compare([latte, photos, oat]);
  assert.equal(first.title, 'Compare lattes');
  assert.deepEqual(ids(first), [2, 1]);
  assert.match(first.id, /^intent:Coffee:[a-f0-9]{8}$/);
  for (const patch of [
    { title_only: true }, { status: 'partial' }, { status: 'queued' }, { status: 'failed' },
    { depth: 'caption' }, { source_version: '' }, { title: '' }, { entries: [] },
    { created_at: 'bad' }, { created_at: new Date(now + hour).toISOString() },
    { entries: [{ ...entry('late', 8) }] }, { entries: [{ ...entry('wrong time'), t: '00:01' }] },
    { entries: [{ ...entry('summary'), source: 'summary' }] },
    { imported: { source: 'links' } }, { tags: ['medical'] }, { summary: '糖尿病饮食' },
  ]) assert.deepEqual(compare([latte, { ...oat, ...patch }]), [], JSON.stringify(patch));
});

test('same video with another instruction does not qualify as multiple saves', () => {
  assert.deepEqual(compare([latte, { ...oat, id: latte.id }]), []);
  assert.deepEqual(compare([latte, { ...oat, video: { ...latte.video, source_url: latte.video.source_url + '#t=3' } }]), []);
  const shared = { duration: 20, id: 9021 };
  assert.deepEqual(compare([{ ...latte, video: shared }, { ...oat, video: shared }]), []);
  const rows = Array.from({ length: 12 }, (_, id) => card(id + 1, 'Coffee ' + id));
  assert.equal(compare(rows)[0].cards.length, 4);
});

test('an exact earlier entry and a matching pair survive when recent intent expires', () => {
  const earlier = card(8, '相机参数', 'other', 12, { entries: [entry('DSLR', 0, 'a'), entry('Adjust shutter', 5, 'b')] });
  const rows = [photos, scene, earlier];
  const result = rankSuggestions(rows, {}, now + 400 * hour);
  assert.equal(result.some(s => s.kind === 'intent'), false);
  const pair = result.find(s => s.kind === 'related');
  assert.deepEqual(ids(pair), [3, 4]);
  assert.match(pair.title, /flat lay/);
  const revive = result.find(s => s.kind === 'rediscover');
  assert.deepEqual(ids(revive), [8]);
  assert.equal(revive.entry, earlier.entries[1]);
  assert.match(revive.reason, /00:05/);
  assert.deepEqual(rankSuggestions([earlier], {}, now), []);
  assert.equal(rankSuggestions([earlier], { Photography: 5 }, now + 400 * hour)[0].entry.id, 'b');
});

test('feedback identity is stable across ordering and weight changes, and invalidates on source replacement', () => {
  const rows = [latte, oat, card(11, '清晨城市漫步', 'place', 3), card(12, 'Walking route by the sea', 'other', 2)];
  const initial = rankSuggestions(rows, {}, now);
  assert.equal(initial[0].topic, 'Coffee');
  assert.deepEqual(rankSuggestions(rows.slice().reverse(), {}, now), initial);
  const travel = rankSuggestions(rows, { Travel: 5 }, now);
  assert.equal(travel[0].topic, 'Travel');
  assert.equal(travel.find(s => s.topic === 'Coffee').id, initial[0].id);
  assert.notEqual(compare([latte, { ...oat, source_version: 'rev2' }])[0].id, initial[0].id);
  assert.notEqual(compare([latte, { ...oat, created_at: new Date(now).toISOString() }])[0].id, initial[0].id);
});

test('false intent cues do not turn unrelated stock footage or bulk imports into suggestions', () => {
  assert.deepEqual(rankSuggestions([card(7, 'Desk view', 'other'), card(8, 'Another sunset', 'other')], {}, now), []);
  const imported = [latte, oat, scene, photos].map(c => ({ ...c, imported: { source: 'favorites' } }));
  assert.deepEqual(rankSuggestions(imported, {}, now), []);
  assert.deepEqual(rankSuggestions([card(1, 'Yoga for depression'), card(2, '瑜伽：缓解焦虑')], {}, now), []);
});
