import type { Recipe, RecipeChecks } from './api';

export type Supply = { text: string; seasoning: boolean; ids: string[]; dishes: string[] };

export function supplies(recipes: Recipe[], selected: number[], missingOnly: boolean, checks: RecipeChecks) {
  const grouped = new Map<string, Supply>();
  selected.forEach(i => {
    const dish = recipes[i];
    dish.prep.forEach((item, j) => {
      const id = i + ':prep:' + j;
      if (missingOnly && checks[id]) return;
      // Group identical labels only. Never add quantities or assume different units are interchangeable.
      const key = item.text.trim().toLowerCase();
      const row = grouped.get(key) ?? { ...item, ids: [] as string[], dishes: [] as string[] };
      row.ids.push(id);
      row.dishes.push(dish.original || dish.dish);
      grouped.set(key, row);
    });
  });
  return [...grouped.values()];
}

export function dishSymbol(name: string) {
  const choices: [RegExp, string][] = [
    [/tomato|番茄|西红柿/i, '🍅'], [/shrimp|prawn|虾/i, '🍤'], [/wing|chicken|鸡/i, '🍗'],
    [/vermicelli|粉丝/i, '🍜'], [/potato|土豆/i, '🥔'], [/greens|bok choy|cabbage|青菜|包菜/i, '🥬'], [/soup|汤/i, '🥣'],
    [/cake|蛋糕/i, '🍰'], [/egg|蛋/i, '🍳'], [/rice|米饭/i, '🍚'], [/pork|ribs|肉|排骨/i, '🥩'], [/noodle|粉丝|面条/i, '🍜'],
    [/latte|coffee|espresso|拿铁|咖啡/i, '☕'], [/fruit|yogurt|水果/i, '🍓'], [/fish|鱼/i, '🐟'],
    [/salad|沙拉/i, '🥗'], [/bread|toast|面包/i, '🍞'],
  ];
  return choices.find(([pattern]) => pattern.test(name))?.[1] || '🍽️';
}
