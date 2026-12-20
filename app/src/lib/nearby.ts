import type { Card } from './api';

export type PlacePreview = {
  name: string;
  address: string;
  city: string;
  source?: { id: string; created: string; version: string; proof?: string; moment?: string };
  title: string;
};

// A named venue with an address can be reviewed, never treated as a verified coordinate.
export function placePreviews(cards: Card[]): PlacePreview[] {
  const places: PlacePreview[] = [];
  for (const card of cards) {
    if (card.status !== 'done' || card.title_only || !card.created_at || !card.source_version) continue;
    for (const [i, entity] of (card.entities ?? []).entries()) {
      if (entity.kind !== 'place') continue;
      const name = entity.name?.trim(), address = entity.address?.trim(), city = entity.city?.trim();
      if (!name || !address || !city || [name, address].some(x => x.toLowerCase() === city.toLowerCase())) continue;
      const source: PlacePreview['source'] = {
        id: String(card.id), created: card.created_at, version: card.source_version,
      };
      if (entity.t && card.depth === 'full') {
        source.proof = 'e' + i;
        source.moment = entity.t;
      }
      places.push({ name, address, city, source, title: card.title });
    }
  }
  return places.sort((a, b) => a.name.localeCompare(b.name));
}

export const sampleFlorist: PlacePreview = {
  name: 'Clover & Stem', city: 'Rosewood', address: '12 Petal Lane', title: 'An afternoon at a flower shop',
};

export function samePlaceSource(place: PlacePreview, card: Card) {
  return !!place.source && placePreviews([card]).some(p => p.name === place.name &&
    p.address === place.address && p.city === place.city &&
    JSON.stringify(p.source) === JSON.stringify(place.source));
}

export function venueKey(place: PlacePreview) {
  // Different videos of the same address share a single reminder per preview.
  return JSON.stringify([place.source ? 'save' : 'sample', place.city, place.address]).toLowerCase();
}

export type Arrival = {
  enabled: boolean;
  confirmed: boolean;
  radius: number;
  distance: number;
  hour: number;
  previous?: 'sent' | 'ignored';
};

export function checkArrival(input: Arrival) {
  if (!input.enabled || !input.confirmed) return 'off';
  if (input.previous === 'ignored') return 'ignored';
  if (input.hour >= 22 || input.hour < 8) return 'quiet';
  if (!(input.distance >= 0 && input.distance <= input.radius)) return 'outside';
  return input.previous === 'sent' ? 'repeat' : 'show';
}
