import type { Card, Entry } from './api';

export type Suggestion = {
  id: string;
  kind: 'intent' | 'related' | 'rediscover';
  title: string;
  reason: string;
  topic: string;
  cards: Card[];
  entry?: Entry;
};

// Only these labels can become memories. Don't ingest prompts, notes, queries or an
// AI-generated answer as signals about a person.
const vocabulary = {
  Photography: /\b(?:photography|photographers?|photoshoots?|flat ?lay|camera settings?|dslr|portrait lighting|composition tips)\b|摄影|拍摄|构图|布光|俯拍|相机参数/,
  Coffee: /\b(?:coffee|espresso|latte|cold brew|cappuccino|barista|pour ?over)\b|咖啡|拿铁|冷萃|手冲/,
  Smartphones: /\b(?:smartphones?|iPhone\w*|mobile phones?|cameraphone|android phone|foldable phone)\b|手机|折叠屏/i,
  Cooking: /\b(?:cooking|homecooking|stir ?fry|chef|recipes?|meal prep|pasta)\b|烹饪|菜谱|食谱|家常菜|炒菜/,
  Travel: /\b(?:travel|itinerar(?:y|ies)|road trip|packing tips|walking route|photo walk|sightseeing)\b|旅行|旅游|行程|路线|打卡地|城市漫步/,
  Yoga: /\b(?:yoga|vinyasa|asana)\b|瑜伽|体式/,
  Fitness: /\b(?:workouts?|gym|fitness|strength training|weightlifting|dumbbells?|barbell|pilates)\b|健身|力量训练|哑铃|普拉提/,
  Music: /\b(?:music|guitar|piano|violin|songwriting|drums|guitarist)\b|音乐|吉他|钢琴|乐器|作曲/,
  Reading: /\b(?:reading|books?|novels?|literature|writers?|authors?|bookstore)\b|阅读|读书|书评|文学|作家|小说/,
  'Home design': /\b(?:interior design|room makeover|home decor|bedroom decor|renovation)\b|装修|家居|室内设计/,
  Gardening: /\b(?:gardening|houseplants?|floral design|floristry|flower arrangement|plant care|nursery)\b|园艺|插花|养花|花艺|盆栽/,
  Makeup: /\b(?:makeup|cosmetics|blush|eyeshadow)\b|美妆|化妆|眼妆/,
  Hiking: /\b(?:hiking|backpacking|trekking|hike)\b|徒步|登山/,
  Basketball: /\b(?:basketball|streetball|layup|slam dunk)\b|篮球|运球|投篮|上篮/,
  Running: /\b(?:jogging|running|marathon)\b|跑步|慢跑|马拉松/,
  Dance: /\b(?:dance|dancers?|choreography|ballet)\b|舞蹈|编舞|街舞|芭蕾/,
  Film: /\b(?:filmmaking|cinematography|movies?|videography|video editing|film reviews?)\b|电影|剪辑|运镜|影评/,
  Space: /\b(?:spacecraft|aerospace|astronomy|astronauts?|nasa|rockets?)\b|航天|天文|太空|火箭/,
  Programming: /\b(?:programming|coding|typescript|javascript|software development)\b|编程|程序开发|软件开发/,
  Art: /\b(?:painting|drawing|sketching|watercolo[u]?r|illustration)\b|绘画|素描|插画|水彩/,
  Cycling: /\b(?:cycling|bicycle|bikepacking|bike ride)\b|骑行|自行车/,
  Baking: /\b(?:baking|bread making|baker|pastry|sourdough)\b|烘焙|烤面包|甜点/,
  DIY: /\b(?:diy|crafts?|woodworking)\b|手工|木工/,
  Animals: /\b(?:pets?|dogs?|cats?|puppies|kittens|wildlife)\b|宠物|猫咪|狗狗|野生动物/,
};
type Topic = keyof typeof vocabulary;
export const SUGGESTION_TOPICS: readonly Topic[] = Object.keys(vocabulary) as Topic[];

const sensitive = /\b(?:medical|medicine|diagnos\w*|disease|heart failure|cancer|diabetes|depression|anxiety|mental health|therapy|medication|pregnan\w*|religio\w*|politic\w*|sexual\w*|addiction|weight loss|eating disorder|debt)\b|医疗|病历|诊断|处方|糖尿病|癌症|抑郁|焦虑|心理疾病|怀孕|孕期|宗教|政治|性取向|减肥|负债/;
const textOf = (card: Card) => [card.title, ...(card.tags ?? [])].join(' ').normalize('NFKC').toLowerCase();

export function topicsFor(card: Card): Topic[] {
  if (card.status !== 'done' || card.title_only || card.depth !== 'full') return [];
  const text = textOf(card);
  if (sensitive.test([text, card.summary, ...(card.entries ?? []).map(e => e.name)].join(' ').toLowerCase())) return [];
  const matches = SUGGESTION_TOPICS.filter(topic => vocabulary[topic].test(text));
  // A phone in a scene isn't a review. Likewise photographing a drink isn't brewing it.
  if (matches.includes('Smartphones') && (card.type === 'product' ||
      /\b(?:review|buying guide|buyer's guide|specs)\b|测评|评测|选购/.test(text))) return ['Smartphones'];
  if (matches.includes('Travel') && /\b(?:itinerary|walking route|photo walk)\b|路线|行程/.test(text)) return ['Travel'];
  if (matches.includes('Photography') && card.type !== 'recipe') return ['Photography'];
  if (matches.includes('Coffee')) return ['Coffee'];
  if (matches.includes('Baking')) return ['Baking'];
  if (matches.includes('Yoga')) return ['Yoga'];
  return matches.filter(topic => topic !== 'Smartphones').slice(0, 2);
}

const hour = 3_600_000;
const week = 168 * hour;
type Source = { card: Card; at: number; text: string; entries: Entry[] };

// Shared, specific subjects are stronger than category membership. These labels
// describe the videos, never the viewer or a claim that both show one exact technique.
const facets: Partial<Record<Topic, [string, RegExp][]>> = {
  Photography: [
    ['product photography', /\b(?:product photos?|product photography|commercial shoot)\b|产品摄影|商品拍摄|静物摄影/],
    ['flat lay composition', /\b(?:flat ?lay|overhead composition)\b|俯拍|平铺构图/],
    ['portrait lighting', /\b(?:portraits?|portrait lighting)\b|人像|肖像/],
    ['camera settings', /\b(?:manual mode|camera settings|shutter speed|aperture)\b|快门|光圈|相机参数/],
  ],
  Coffee: [['lattes', /\blattes?\b|拿铁/], ['iced coffee', /\b(?:iced coffee|cold brew|iced latte)\b|冷萃|冰咖啡|冰拿铁/],
    ['espresso', /\bespresso\b|意式浓缩/]],
  Travel: [['walking routes', /\b(?:walking route|photo walk|nature walk)\b|漫步|步行路线/],
    ['packing', /\b(?:packing|carry on)\b|行李|打包/]],
  Cooking: [['stir-fries', /\bstir ?fry\b|炒菜|小炒/], ['breakfast', /\bbreakfast\b|早餐/]],
  Music: [['guitar', /\bguitar\b|吉他/], ['piano', /\bpiano\b|钢琴/]],
  Fitness: [['strength training', /\b(?:weights?|barbell|dumbbells?|strength)\b|力量|杠铃|哑铃/]],
};

function timedEntry(card: Card, entry: Entry) {
  const start = entry.start_s;
  return entry.source === 'video' && !!entry.id && !!entry.name.trim() && !!entry.t &&
    /^(?:\d+:)?[0-5]?\d:[0-5]\d$/.test(entry.t) && start != null && Number.isFinite(start) && start >= 0 &&
    (card.video.duration == null || start < card.video.duration) &&
    entry.t.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) === Math.round(start);
}

function sources(cards: Card[], now: number) {
  const seen = new Set<string>();
  const groups = new Map<Topic, Source[]>();
  const sorted = cards.map(card => ({ card, at: Date.parse(card.created_at) }))
    .filter(row => Number.isFinite(row.at) && row.at <= now)
    .sort((a, b) => b.at - a.at || b.card.id - a.card.id);
  for (const { card, at } of sorted) {
    if (!card.title?.trim() || !card.source_version || !card.video || !Number.isSafeInteger(card.id)) continue;
    const entries = card.entries?.filter(e => timedEntry(card, e));
    if (!entries?.length) continue;
    const topics = topicsFor(card);
    if (!topics.length) continue;
    const video = card.video as Card['video'] & { id?: number };
    const key = video.source_url?.split('#')[0] || (video.id != null ? 'v:' + video.id : 'c:' + card.id);
    if (seen.has(key) || seen.has('id:' + card.id)) continue;
    seen.add(key);
    seen.add('id:' + card.id);
    const source = { card, at, entries, text: textOf(card) };
    for (const topic of topics) {
      const group = groups.get(topic) ?? [];
      group.push(source);
      groups.set(topic, group);
    }
  }
  return groups;
}

// Stable, opaque feedback key independent of display order and copy. Changing
// a source version or reusing a deleted row ID invalidates its previous feedback.
function suggestionId(kind: Suggestion['kind'], topic: Topic, cards: Card[], entry?: Entry) {
  const keys = cards.map(c => [c.id, c.created_at, c.source_version].join('/')).sort();
  const text = JSON.stringify([keys, entry?.id]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return kind + ':' + topic + ':' + (hash >>> 0).toString(16).padStart(8, '0');
}

export function rankSuggestions(cards: Card[], weights: Record<string, number>, now: number): Suggestion[] {
  const candidates: { suggestion: Suggestion; score: number }[] = [];
  const groups = sources(cards, now);
  const latest = Math.max(...Array.from(groups.values(), group => group[0].at));
  for (const [topic, group] of groups) {
    const weight = Number.isFinite(weights[topic]) ? Math.min(5, Math.max(0, weights[topic])) : 0;
    const label = topic === 'DIY' ? topic : topic.toLowerCase();
    const add = (kind: Suggestion['kind'], picks: Source[], score: number, title: string, reason: string, entry?: Entry) => {
      const cards = picks.map(s => s.card);
      const id = suggestionId(kind, topic, cards, entry);
      const freshness = Math.max(0, 1 - (latest - group[0].at) / week);
      candidates.push({ score: score + weight * 2 + freshness,
        suggestion: { kind, topic, cards, id, title, reason, entry } });
    };
    // Recent activity expires against wall time. Batch imports never imply an intent.
    const direct = group.filter(s => !s.card.imported);
    const newer = direct.filter(s => direct[0].at - s.at < 4 * hour);
    const active = newer.filter(s => now - s.at <= week);
    const recent = active.length > 1 ? active : direct.filter(s => now - s.at <= week);
    const details = facets[topic] ?? [];
    const focus = details.find(([, pattern]) => recent.filter(s => pattern.test(s.text)).length >= 2);
    const picks = (focus ? recent.filter(s => focus[1].test(s.text)) :
      recent.filter(s => s.card.type === recent[0].card.type && s.card.type !== 'other')).slice(0, 4);
    if (picks.length >= 2) {
      const subject = focus?.[0] ?? label;
      add('intent', picks, 6 + (focus ? 1 : 0), 'Compare ' + subject,
        picks.length + ' videos about ' + subject + ' saved in the last 7 days.');
    }
    // "Earlier" is relative to a newer source, even when a library hasn't changed
    // for months. Don't treat adjacent saves from one session as resurfaced work.
    const earlier = newer.length ? group.filter(s => newer[0].at - s.at >= 4 * hour) : [];
    for (const [subject, pattern] of details) {
      const anchor = newer.find(s => pattern.test(s.text));
      const prior = earlier.find(s => pattern.test(s.text));
      if (!anchor || !prior || (picks.length === 2 && picks.includes(anchor) && picks.includes(prior))) continue;
      // A multi-step source gives Plan more material than two single shots.
      const multi = anchor.entries.length > 1 || prior.entries.length > 1;
      add('related', [anchor, prior], multi ? 6.5 : 6, 'Two takes on ' + subject,
        'This newer video pairs with an earlier save on the same subject.');
    }

    // A preference can also bring back a single older save without another matching video.
    const pool = earlier.length ? earlier : weight > 0 ? group.filter(s => now - s.at > week || latest - s.at >= 4 * hour) : [];
    const source = pool.find(s => s.entries.length > 1 && s.entries.some(e => e.start_s! > 0)) ??
      pool.find(s => s.entries.some(e => e.start_s! > 0)) ?? pool[0];
    if (source) {
      const entry = source.entries.find(e => e.start_s! > 0) ?? source.entries[0];
      add('rediscover', [source], source.entries.length > 1 ? 5.5 : 5, entry.name,
        'An earlier ' + label + ' save. Jump to ' + entry.t + '.', entry);
    }
  }
  const ranked = candidates.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return ranked.map(row => row.suggestion).filter(s => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  }).slice(0, 24);
}
