const test = require('node:test');
const assert = require('node:assert/strict');
const { editTrip, suggested, nextStop, leg } = require('../src/lib/trip.ts');

const stops = ['a', 'b', 'c'].map(id => ({ id }));
const base = { stops: suggested(stops), visited: [], revision: 0 };

test('Order, day moves and visit history stay distinct', () => {
  const moved = editTrip(base, 'a', 'down');
  assert.deepEqual(moved.stops.map(x => x.id), ['b', 'a', 'c']);
  const split = editTrip(moved, 'b', 'later');
  assert.deepEqual(split.stops, [{ id: 'a', day: 1 }, { id: 'c', day: 1 }, { id: 'b', day: 2 }]);
  assert.equal(editTrip(split, 'b', 'up'), split);
  const marked = editTrip(split, 'a', 'visit');
  assert.equal(nextStop(marked, 'b'), 'c');
  const hidden = editTrip(marked, 'a', 'toggle');
  assert.equal(editTrip(hidden, 'a', 'toggle').visited[0], 'a');
  assert.deepEqual(base.visited, []);
  assert.deepEqual(suggested([{ id: 'a', day: 3 }, { id: 'b' }]).map(s => s.day), [3, 3]);
});

test('Map pins keep their positions when reversing and skipping a stop', () => {
  const reversed = leg(stops, ['c', 'a'], 'a');
  assert.deepEqual(reversed.map(p => p.slot), [6, 0]);
  assert.deepEqual(reversed.map(p => p.number), [1, 2]);
  const list = Array.from({length: 12}, (_, id) => ({ id: String(id) }));
  const last = leg(list, list.map(s => s.id), '11');
  assert.equal(last.length, 5);
  assert.equal(last[4].number, 12);
  assert.equal(last[4].slot, 6);
});
