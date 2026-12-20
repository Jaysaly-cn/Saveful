import type { Card } from './api';

export type Pin = { name: string; address: string; lat: number; lon: number; origin?: { item: number; version: string; index: string } };
export type Tile = { x: number; y: number; paths: Record<string, string>; labels: [number, number, string, number][] };
export type Area = { x: number; y: number; z: number; width: number; height: number; tiles: Tile[];
  walk: null | { metres: number; seconds: number; legs: number[]; line: [number, number][] } };
export type Pack = { id: string; title: string; points: Pin[]; area: Area; saved: string };
export type PlaceInput = { name: string; address: string; source?: string; item?: number; version?: string; index?: string;
  local?: string; city?: string; day?: number; route?: boolean };

export function inputs(card: Card): PlaceInput[] {
  const seen = new Set<string>();
  const places: PlaceInput[] = [];
  function add(name: string, address: string, city: string, index: string, local?: unknown, day?: number) {
    if (!name) return;
    const key = [name, city || '', address || ''].join('|').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    places.push({ name, address: [address, city].filter(Boolean).join(', '), item: card.id,
      version: card.source_version, source: card.title, index, city, day,
      local: typeof local === 'string' ? local.trim() : undefined, route: day !== undefined });
  }
  let day = 1;
  card.travel?.stops.forEach(s => {
    day = s.day ?? day;
    if (!s.city && !s.address && card.travel?.stops.some(other => other.name === s.name && !!other.city)) return;
    add(s.name, s.address, s.city, s.id, card.entries?.find(e => e.id === s.id)?.fields.original_name, day);
  });
  card.entities.forEach((e, i) => {
    if (e.kind === 'place') add(e.name, e.address, e.city, 'entity-' + i, e.details?.original_name);
  });
  card.entries?.forEach(e => {
    if (e.kind === 'place' && !card.travel?.stops.some(s => s.id === e.id))
      add(e.name, e.fields.address, e.fields.city, e.id, e.fields.original_name);
  });
  if (!places.length && card.type === 'place') add(card.title, '', '', 'title');
  return places;
}

export function terms(p: PlaceInput) {
  const names = (p.local || p.name).split(/\s+[&/]\s+|、|＆/).map(v => v.trim()).filter(Boolean);
  return [...new Set(names.length ? names : [p.name])];
}

export function placeQuery(p: PlaceInput, term = terms(p)[0]) {
  const address = p.local && p.local !== p.name ? p.city : p.address;
  return [term, address].filter(Boolean).join(' ').slice(0, 180);
}

export function coordinates(value: string): Pin | null {
  const raw = value.trim().replace(/，/g, ',');
  const pair = raw.match(/^(?:geo:)?([-+]?\d+(?:\.\d+)?)\s*[, ]\s*([-+]?\d+(?:\.\d+)?)$/i)
    ?? raw.match(/[?&](?:q|ll|query|destination)=(-?\d+(?:\.\d+)?)(?:,|%2c)(-?\d+(?:\.\d+)?)(?:&|$)/i)
    ?? raw.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i);
  if (!pair) return null;
  const lat = Number(pair[1]), lon = Number(pair[2]);
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return { name: lat.toFixed(5) + ', ' + lon.toFixed(5), address: 'WGS84', lat, lon };
}

export function project(area: Pick<Area, 'x' | 'y' | 'z'>, lon: number, lat: number) {
  const scale = 2 ** area.z;
  return { x: ((lon + 180) / 360 * scale - area.x) * 1024,
    y: ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * scale - area.y) * 1024 };
}

export function pinKey(p: Pin) { return p.lat.toFixed(6) + ',' + p.lon.toFixed(6); }
export function sameOrder(a: Pin[], b: Pin[]) {
  return a.length === b.length && a.every((p, i) => pinKey(p) === pinKey(b[i]));
}
export function distance(m: number) {
  return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m';
}

// Keep nearby stops individually tappable. The map draws a leader back to each true point.
export function spreadPins(pins: { x: number; y: number }[], w: number, h: number) {
  const placed: typeof pins = [];
  for (const pin of pins) {
    let best = pin;
    if (pin.x >= 0 && pin.y >= 0 && pin.x <= w && pin.y <= h) {
      let cost = Infinity;
      for (let r = 0; r <= 120; r += 12) {
        for (let i = 0; i < (r ? 12 : 1); i++) {
          const x = pin.x + r * Math.cos(i * Math.PI / 6), y = pin.y + r * Math.sin(i * Math.PI / 6);
          if (x < 18 || x > w - 18 || y < 20 || y > h - 35 || (x > w - 66 && y < 146)) continue;
          const crowd = placed.some(p => Math.hypot(p.x - x, p.y - y) < 41);
          const score = r + (crowd ? 1000 : 0) + Math.abs(x - pin.x) / 5;
          if (score < cost) { cost = score; best = { x, y }; }
        }
        if (cost < r + 12) break;
      }
    }
    placed.push(best);
  }
  return placed;
}

export function fit(area: Area, points: Pin[], w: number, h: number) {
  const coords = [...points.map(p => project(area, p.lon, p.lat)),
    ...(area.walk?.line ?? []).map(([lon, lat]) => project(area, lon, lat))];
  const xs = coords.map(p => p.x), ys = coords.map(p => p.y);
  const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
  return { x: (l + r) / 2, y: (t + b) / 2,
    scale: Math.max(.03, Math.min((w - 115) / Math.max(180, r - l), (h - 84) / Math.max(180, b - t))) };
}
