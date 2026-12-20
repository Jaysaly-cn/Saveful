import type { Card } from './api';
import { frameChoices, recommendFrames } from './frameStudy';
import { objectCandidates, recommendObjects } from './objectStudy';
import { recommendSettings, settingRows } from './settingStudy';

export type Purpose = 'frames' | 'objects' | 'settings' | 'guide' | 'compare' | 'moments' | 'replay' | 'frame';
export type IntentHint = {
  source_version: string; ranked: string[]; excluded: string[]; proof?: string; mode: 'ai' | 'fallback';
};
export type Selection = {
  primary: Purpose; secondary?: Purpose; options: Purpose[]; choice?: boolean;
  gap?: string; unmet?: boolean; needsHint?: boolean; proof?: string; reason: string; explicit: boolean;
};
export type IntentInput = {
  text?: string; preset?: Purpose; manual?: Purpose; pinned?: Purpose; resume?: boolean; hint?: IntentHint;
};

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/−/g, '-').trim();
const denied = /不要|不用|不需要|不想|无需|(?:^|\s)别|排除|不看|不选|不买|不比较|不对比|\b(?:do not|don't|don’t|no|not|without|skip|avoid|ignore|exclude)\b/i;
const ordered = /先.+再|然后|接着|\b(?:first|then|afterwards)\b/i;
const pair = /(?:对[比照]|比较).{0,9}(?:画面|机位|构图|角度|镜头|帧|动作)|双帧|两帧|两[个种]?(?:机位|角度)|前后[对比照]|\b(?:compare|contrast|two|both|match)\b.{0,24}\b(?:frames?|shots?|views?|angles?|compositions?)\b|side.by.side/;
const visual = /单帧|构图|画面|摆盘|取景|机位|俯拍|仰拍|截图|镜头|角度|\b(?:frames?|visuals?|framing|composition|angles?|stills?|shots?|overhead|plating)\b/;
const rules: [Purpose, RegExp][] = [
  ['guide', /跟做|步骤|教程|逐步|操作顺序|一步步|\b(?:steps?|instructions?|follow[ -]along|walkthrough|tutorial)\b/],
  ['objects', /物件|物品|道具|器材|装备|布景|手袋|家具|工具清单|背景布|灯具|灯光|\b(?:objects?|items?|gear|props?|equipment|kit|furniture|backdrop|lights?|handbag)\b/],
  ['settings', /参数|摄影风格|照片风格|照片配置|感光度|快门|光圈|色调|调色板|白平衡|\b(?:iso|aperture|shutter|camera settings?|parameters?|photo(?:graphic)? styles?|white balance)\b|\bf\s*\/\s*\d+|1\s*\/\s*\d+/],
  ['compare', /选机|选手机|买哪|选哪|机型|比较|对比|对照|横评|选购|\b(?:buy|compare|comparison|versus|vs|which model)\b/],
  ['replay', /回看原片|看原片|播放原片|重播|\b(?:watch (?:the )?original|replay)\b/],
  ['moments', /技巧|知识|要点|手势|时刻|时间点|片段|双指|角标|\b(?:tips?|techniques?|gestures?|badges?|moments?|highlights?|timestamps?)\b/],
];

function classify(phrase: string): Purpose | undefined {
  if (pair.test(phrase)) return 'frames';
  if (visual.test(phrase)) return 'frame';
  return rules.find(([, pattern]) => pattern.test(phrase))?.[0];
}

// A named value needs its own evidence. An unrelated camera setting cannot satisfy a light-power request.
function missingField(phrase: string, card: Card) {
  const text = [...card.key_points.map(p => p.text), ...card.frames.map(f => f.caption)].join(' ');
  if (/功率|瓦数|\b(?:watts?|wattage|light(?:ing)? power)\b/.test(phrase) && !/\d\s*(?:w(?:atts?)?\b|瓦)/i.test(text))
    return 'Light power is not specified in this video.';
  if (/克数|多少克|\bgrams?\b/.test(phrase) && !/\d\s*(?:g(?:rams?)?\b|克)/i.test(text))
    return 'The video does not give amounts in grams.';
  return undefined;
}

function sources(card: Card) {
  const ready = (card.status === 'done' || card.status === 'partial') && !card.title_only && !!card.source_version;
  const full = ready && card.depth === 'full';
  const valid = (s: number | null) => s != null && Number.isFinite(s) && s >= 0 &&
    (card.video.duration == null || s < card.video.duration);
  const frames = full ? frameChoices(card) : [];
  const objects = full ? objectCandidates(card) : [];
  const settings = full ? settingRows(card) : [];
  const entries = ready ? card.entries?.filter(e => e.name.trim()) ?? [] : [];
  const points = full ? card.key_points.flatMap((p, i) => p.t && valid(p.start_s) && p.text.trim()
    ? [{ proof: 'p' + i, text: p.text, t: p.t }] : []) : [];
  const moments = [
    ...entries.filter(e => full && e.source === 'video' && e.t && valid(e.start_s)).map(e => ({
      proof: 'entry:' + e.id, text: [e.name, e.fields?.original_name, e.description].join(' '), t: e.t,
    })),
    ...points,
  ];
  const options: Purpose[] = [];
  if (full && card.guide?.version && card.guide.steps.length && card.guide.steps.every(step =>
    points.some(p => p.proof === 'p' + step.point_index) &&
    (step.frame_index == null || frames.some(f => f.proof === 'f' + step.frame_index)))) options.push('guide');
  if (entries.length) options.push('compare');
  if (settings.length) options.push('settings');
  if (objects.length) options.push('objects');
  if (frames.length >= 2) options.push('frames');
  if (frames.length) options.push('frame');
  if (moments.length || frames.length) options.push('moments');
  if (card.open_url) options.push('replay');
  return { options, frames, moments, settings, objects, guide: card.guide };
}
type Sources = ReturnType<typeof sources>;

// Prefer concrete titles (including their original-language aliases) over loose matches in a summary.
function matchingMoment(rows: Sources['moments'], phrase: string) {
  const words = phrase.match(/[a-z0-9]{3,}/g);
  const tokens = new Set([...(words || []).filter(w => w && !/^(?:the|and|how|for|show|want|save|find|just|only|this|that)$/.test(w)),
    ...Array.from(phrase.matchAll(/(?=([\u3400-\u9fff]{2}))/g), m => m[1])]);
  const hits = rows.map(row => {
    const text = normalize(row.text);
    return { row, score: [...tokens].filter(token => text.includes(token)).length };
  }).filter(h => h.score > 0).sort((a, b) => b.score - a.score);
  if (!hits.length || hits.some(h => h.score === hits[0].score && h.row.t !== hits[0].row.t)) return;
  return hits[0].row.proof;
}

const timePattern = /\b(?:\d{1,2}:)?\d{1,2}:[0-5]\d\b/;
function resolve(purpose: Purpose, phrase: string, data: Sources, hint?: string): { proof?: string; gap?: string } {
  const { moments, frames, objects, settings } = data;
  const at = phrase.match(timePattern)?.[0].padStart(5, '0');
  if (purpose === 'frame') {
    const source = at ? frames.find(f => f.frame.t === at)
      : /最后|成品|\b(?:last|final|finished)\b/.test(phrase) ? frames.at(-1)
      : frames.find(f => f.proof === hint) ?? frames[0];
    return source ? { proof: source.proof } : { gap: 'No frame was saved at that time.' };
  }
  if (purpose === 'moments') {
    const match = at ? moments.find(p => p.t === at)?.proof ?? frames.find(f => f.frame.t === at)?.proof
      : matchingMoment(moments, phrase) ?? hint;
    return !match && at ? { gap: 'No saved moment matches that time.' } : { proof: match };
  }
  if (purpose === 'settings') {
    const shutter = phrase.match(/\b1\s*\/\s*(\d+)(?!\d|[./]\d)/)?.[1];
    const aperture = phrase.match(/(?:\bf\s*\/?|\baperture|光圈)\s*([0-9]+(?:\.[0-9]+)?)/)?.[1];
    const iso = phrase.match(/(?:\biso|感光度)\s*(\d+)/)?.[1];
    const fields: [RegExp, string, string | undefined][] = [
      [/\bshutter\b|快门/, 'Shutter', shutter && '1/' + shutter + ' s'],
      [/\baperture\b|光圈/, 'Aperture', aperture && 'f/' + aperture],
      [/\biso\b|感光度/, 'ISO', iso],
      [/摄影风格|照片风格|照片配置|photo(?:graphic)? styles?/, 'Tone', undefined],
      [/白平衡|white balance/, 'White balance', undefined],
    ];
    const rows = settings.filter(row => (!at || row.main.source.time === at) &&
      fields.every(([name, field, value]) => (!value && !name.test(phrase)) ||
        [row.main, ...row.conditions].some(v => v.name === field && (!value || v.value === value))));
    if (!rows.length) return { gap: 'No verified setting matches that request.' };
    const row = rows.find(r => r.main.source.proof === hint) ?? rows[0];
    return { proof: row.main.source.proof };
  }
  if (purpose === 'objects') {
    const furniture = /家具|\bfurniture\b/.test(phrase);
    const matches = objects.filter(o => (!at || o.time === at) &&
      (!furniture || /桌|椅|沙发|床|柜|\b(?:table|chair|bed|sofa|desk|cabinet|shelf)\b/i.test(o.label)));
    if (!matches.length) return { gap: 'No matching objects were identified.' };
    return { proof: (matches.find(o => o.proof === hint) ?? matches[0]).proof };
  }
  return { proof: hint };
}

function validHintProof(hint: IntentHint, data: Sources) {
  const timed = data.moments.some(row => row.proof === hint.proof);
  const frame = data.frames.some(row => row.proof === hint.proof);
  switch (hint.ranked[0]) {
    case 'moments':
    case 'replay': return timed || frame;
    case 'compare': return timed && hint.proof?.startsWith('entry:');
    case 'guide': return data.guide?.steps.some(step => 'p' + step.point_index === hint.proof);
    case 'settings': return data.settings.some(row => row.main.source.proof === hint.proof);
    case 'objects': return data.objects.some(row => row.proof === hint.proof);
    case 'frames':
    case 'frame': return frame;
    default: return false;
  }
}

export function selectPurpose(card: Card, input: IntentInput = {}): Selection {
  const data = sources(card);
  const { options } = data;
  const available = (id: string): id is Purpose => options.includes(id as Purpose);
  const text = normalize(input.text ?? '');
  const suggestion = input.hint;
  const hint = text && suggestion?.mode === 'ai' && suggestion.source_version === card.source_version &&
    Array.isArray(suggestion.ranked) && Array.isArray(suggestion.excluded) &&
    (!suggestion.proof || validHintProof(suggestion, data)) ? suggestion : undefined;
  const canAsk = !!text && !hint && card.status === 'done' && card.depth === 'full' && !card.title_only;
  const resume = input.resume && available('guide');
  const override = input.manual && available(input.manual) ? input.manual
    : input.pinned && available(input.pinned) ? input.pinned : resume ? 'guide' : undefined;
  const excluded = new Set<Purpose>();
  const requested = new Map<Purpose, string>();
  let gap: string | undefined;
  for (const phrase of text.split(/[,;!?，。；、！？\n]|\.(?!\d)|然后|再(?=看|对|比|选|挑|记)|以及|同时|还想|也想|并且|但是|只想|只看|只记|和(?=买|选|对|比|看)|\b(?:but|then|and|also|instead)\b/)) {
    const purpose = classify(phrase) ?? (timePattern.test(phrase) ? 'moments' : undefined);
    if (denied.test(phrase.replace(/\bnot only\b/g, ''))) {
      if (purpose) excluded.add(purpose);
      continue;
    }
    const missing = missingField(phrase, card);
    if (missing) { gap = missing; continue; }
    if (purpose) requested.set(purpose, phrase);
  }
  // Strong user language wins over a preset or a late model suggestion.
  for (const id of hint?.excluded ?? []) if (available(id) && !requested.has(id)) excluded.add(id);
  if (!requested.size && !gap && text && !excluded.size) {
    const proof = matchingMoment(data.moments, text);
    if (proof && data.moments.some(m => m.proof === proof && normalize(m.text).includes(text))) requested.set('moments', text);
  }
  if (!requested.size && !gap) {
    for (const id of hint?.ranked ?? []) if (available(id)) requested.set(id, text);
    if (!requested.size && input.preset && !excluded.has(input.preset)) requested.set(input.preset, text);
  }
  const choices = new Map<Purpose, string | undefined>();
  for (const [id, phrase] of requested) {
    if (excluded.has(id)) continue;
    if (!available(id)) {
      gap ??= id === 'guide' ? 'There are no verified steps to follow.' : 'This video lacks evidence for that request.';
      if (id === 'frames' && available('frame') && !excluded.has('frame')) choices.set('frame', data.frames[0].proof);
      continue;
    }
    const resolved = resolve(id, phrase, data, hint?.ranked[0] === id ? hint.proof : undefined);
    if (resolved.gap) gap ??= resolved.gap;
    else choices.set(id, resolved.proof);
  }
  if (override) {
    // Choosing a specific option must keep the user's exact moment or parameter,
    // even when that option was second in a two-purpose request.
    return { primary: override, options, explicit: true, proof: choices.get(override),
      secondary: !input.manual && resume && override !== 'guide' ? 'guide' : undefined,
      reason: input.manual ? 'Selected for this visit.' : input.pinned === override ? 'Your default for this video.' : 'Continue where you paused.' };
  }
  const [primary, secondary] = choices.keys();
  if (primary) {
    return { primary, secondary, options, explicit: true, proof: choices.get(primary), gap,
      needsHint: canAsk && !gap && !secondary && primary === 'moments' && !choices.get(primary),
      choice: !!secondary && !ordered.test(text), reason: text ? 'Based on your request.' : 'Based on your selection.' };
  }
  const fallback = (['replay', 'moments', 'frame'] as Purpose[]).find(id => available(id) && !excluded.has(id));
  if (gap || !options.length || card.title_only || !card.source_version || !['done', 'partial'].includes(card.status)) {
    return { primary: fallback ?? 'replay', options, gap: gap ?? 'No usable evidence is available yet.',
      reason: 'Check the original source.', explicit: true, unmet: true };
  }
  const defaults: Purpose[] = [
    'guide',
    ...(card.tool === 'compare' ? ['compare' as const] : []),
    ...(available('settings') && recommendSettings(card) ? ['settings' as const] : []),
    ...(available('objects') && recommendObjects(card) ? ['objects' as const] : []),
    ...(available('frames') && recommendFrames(card) ? ['frames' as const] : []),
    ...(card.tool === 'replay' ? ['replay' as const] : []),
    'moments', 'replay',
  ];
  const valid = defaults.filter(id => available(id) && !excluded.has(id));
  if (text && !excluded.size) {
    const first = fallback ?? valid[0] ?? options[0];
    return { primary: first, options, secondary: valid.find(id => id !== first),
      explicit: false, needsHint: canAsk, reason: 'Choose what to keep from this video.' };
  }
  const first = valid[0] ?? fallback ?? options.find(id => !excluded.has(id)) ?? 'replay';
  return { primary: first, options, explicit: false, reason: 'Suggested from the saved content.' };
}
