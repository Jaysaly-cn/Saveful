import type { Itinerary, Stop } from './api';

export function suggested(stops: Stop[]): Itinerary['stops'] {
  let day = 1;
  return stops.map(s => {
    day = s.day ?? day;
    return { id: s.id, day };
  }).sort((a, b) => a.day - b.day);
}

export type Edit = 'visit' | 'toggle' | 'up' | 'down' | 'earlier' | 'later';
export function editTrip(state: Itinerary, id: string, op: Edit): Itinerary {
  const { stops, visited } = state;
  const i = stops.findIndex(s => s.id === id);
  if (op === 'toggle') return { ...state, stops: i >= 0 ? stops.filter(s => s.id !== id) :
    [...stops, { id, day: stops.at(-1)?.day ?? 1 }] };
  if (i < 0) return state;
  if (op === 'visit') return { ...state, visited: visited.includes(id) ?
    visited.filter(v => v !== id) : [...visited, id] };
  if (op === 'earlier' || op === 'later') {
    const day = stops[i].day + (op === 'later' ? 1 : -1);
    if (day < 1 || day > 99) return state;
    return { ...state, stops: stops.map(s => s.id === id ? { id, day } : s).sort((a, b) => a.day - b.day) };
  }
  const j = i + (op === 'up' ? -1 : 1);
  if (stops[j]?.day !== stops[i].day) return state;
  const reordered = [...stops];
  [reordered[i], reordered[j]] = [stops[j], stops[i]];
  return { ...state, stops: reordered };
}

export function nextStop(state: Itinerary, from: string) {
  const i = state.stops.findIndex(s => s.id === from);
  return [...state.stops.slice(i + 1), ...state.stops.slice(0, i)].find(s => !state.visited.includes(s.id))?.id;
}

// Keep a stop anchored to its original place on the diagram even when reordered.
// Long days show overlapping legs, keeping the previous stop visible.
export function leg(stops: Stop[], ids: string[], active: string) {
  const start = Math.max(0, Math.min(ids.length - 5, ids.indexOf(active) - 2));
  const visible = ids.slice(start, start + 5);
  const slots = stops.filter(s => stops.length <= 5 || visible.includes(s.id));
  const pins = [[3], [0, 6], [0, 3, 6], [0, 2, 4, 6], [0, 1, 3, 5, 6]][slots.length - 1];
  return visible.map((id, i) => ({ id, number: i + start + 1, slot: pins[slots.findIndex(s => s.id === id)] }));
}
