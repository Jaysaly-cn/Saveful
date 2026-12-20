import type { Card, Entry, Recipe, RecipeChecks } from './api';

// AI analysis already grouped mentions into subjects. Only suggest one unambiguous family.
export function comparisonSet(card: Card): Entry[] {
  if (card.title_only || !['done', 'partial'].includes(card.status)) return [];
  const groups = new Map<string, Entry[]>();
  for (const e of card.entries ?? []) {
    if ((e.compare_id && e.compare_id !== e.id) || !['product', 'author', 'workout', 'recipe', 'place', 'media'].includes(e.kind)) continue;
    const items = groups.get(e.kind) ?? [];
    if (!items.some(a => (e.review_key && a.review_key === e.review_key) ||
      a.name.trim().toLowerCase() === e.name.trim().toLowerCase())) items.push(e);
    groups.set(e.kind, items);
  }
  const candidates = [...groups.values()].filter(items => items.length >= 2);
  if (candidates.length !== 1 || candidates[0].length > 6) return [];
  return candidates[0];
}

export function draftGoal(cards: Card[], photography: boolean, coffee = false) {
  if (cards.length < 2) return '';
  if (cards.every(c => c.travel || c.type === 'place'))
    return 'Build a day-by-day itinerary. Group nearby stops, respect stated times and keep alternatives separate.';
  if (coffee && cards.every(c => c.recipes?.length || c.type === 'recipe'))
    return 'Make these coffees together. Combine the shopping list, then list quantities, brew time and steps for each drink.';
  if (cards.every(c => c.recipes?.length || c.type === 'recipe'))
    return 'Plan a meal. Combine shopping needs, keep quantities by dish and order prep and cooking steps.';
  if (cards.every(c => c.type === 'workout'))
    return 'Organize the saved movements into a practice session with setup and cues from the videos.';
  if (photography) return 'Make a shoot checklist covering equipment, setup, framing and settings from each source.';
  if (cards.every(c => c.type === 'knowledge'))
    return 'Turn these lessons into a study sequence with a practice task for each topic.';
  if (cards.every(c => c.type === 'product'))
    return 'Build a buying checklist from the reviews, noting disputed claims and details to verify.';
  return 'Combine the selected videos into a practical checklist.';
}

// Propose a combined list without writing a menu on behalf of the user.
export function activeDishes(dishes: Recipe[], checks: RecipeChecks) {
  return dishes.flatMap((d, i) => {
    const manual = checks[i + ':menu'];
    if (manual !== undefined) return manual ? [i] : [];
    const started = d.prep.some((_, j) => checks[i + ':prep:' + j]) ||
      d.steps.some((_, j) => checks[i + ':steps:' + j]);
    const finished = d.steps.length > 0 && d.steps.every((_, j) => checks[i + ':steps:' + j]);
    return started && !finished && d.prep.some((_, j) => !checks[i + ':prep:' + j]) ? [i] : [];
  });
}
