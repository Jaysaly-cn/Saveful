import type { Card } from './api';
import type { StudyPick } from './study';

export type ObjectCandidate = {
  label: string; proof: string; time: string; text: string; image?: string; url?: string | null;
};

// Only copy noun phrases from timed descriptions. No items are inferred from the title.
const nouns = [
  'camera bod(?:y|ies)|camera|camcorder|lens(?:es)?|cage|tripod|monopod|gimbal|viewfinder|headset|headphones|microphone|mic|earphones',
  'backdrop|softbox(?:es)?|reflector|diffuser|ring light|linear lights?|light stand|spotlight|monitor|smartphone|laptop|tablet|keyboard|mouse|speaker|cable|charger|battery|power bank',
  'table|desk|chair|armchair|sofa|couch|lamp|artwork|wall art|framed art|mirror|nightstand|bed|pillow|cushion|shelf|shelves|cabinet|television|TV|bookcase|rug|vase|curtain|plant|duvet|headboard',
  'handbag|backpack|bag|shoes|sneakers|boots|jacket|scarf|sunglasses|hat|necklace|earrings|belt|suitcase|wallet|umbrella',
  'brush cup|pencil holder|brush(?:es)?|bottle|palette|pencil|lipstick|concealer|powder compact|sheet mask|facial roller|eyelash curler',
  'bowl|plate|spoon|fork|knife|pan|cutting board|saucepan|whisk|spatula|mug|kettle|grinder|cup|scale|blender',
  'notebook|pen|marker|canvas|easel|scissors|hammer|screwdriver|wrench|tent|sleeping bag|yoga mat|dumbbell|helmet',
].join('|');
const colors = 'white|black|gr[ae]y|brown|red|orange|yellow|green|blue|pink|purple|beige|silver|gold';
const modifier = colors + '|low|small|large|curved|arched|round|paper|studio|wooden|glass|metal|rectangular|double|twin|sectional|throw|accent|side|coffee|floor|table|bedside|desk|wall|makeup|cosmetic|eyeshadow|skincare|pump|foundation|vanity|macro|zoom|prime|intercom|DSLR|mirrorless|broadcast|video|camera';
const prefix = '(?:(?:' + modifier + ')\\s+){0,4}';
const english = new RegExp('\\b' + prefix + '(?:' + nouns + ')s?\\b', 'gi');
const chinese = /(?:(?:白色|黑色|灰色|红色|黄色|粉色|蓝色|绿色|紫色|木质|金属|玻璃|弧形|圆形|实木|长方形|折叠|桌面|落地|环形|无线|微距|单反|微单|数码|手持)){0,4}(?:相机机身|相机|摄像机|保护框|稳定器|三脚架|脚架|镜头|取景器|耳机|麦克风|话筒|补光灯|柔光箱|柔光灯|背景纸|背景布|反光板|灯架|手机|充电器|充电宝|显示器|平板电脑|电脑|键盘|鼠标|音箱|书桌|餐桌|木桌|矮桌|桌子|扶手椅|弧背椅|椅子|沙发|台灯|吊灯|壁灯|灯具|落地灯|环形灯|挂画|镜子|床头柜|双人床|单人床|床铺|枕头|靠枕|抱枕|书架|电视柜|电视机|地毯|花瓶|绿植|手提包|手袋|背包|双肩包|行李箱|皮鞋|运动鞋|围巾|墨镜|帽子|手表|项链|化妆刷|刷具|眼影盘|粉饼|面膜|口红|按压瓶|水杯|盘子|汤匙|勺子|叉子|菜刀|案板|砧板|炒锅|咖啡杯|磨豆机|画笔|画布|画架|剪刀|扳手|螺丝刀|帐篷|睡袋|瑜伽垫|哑铃|头盔)/g;

const color = new RegExp('\\b(?:' + colors + ')\\b|[白黑灰红黄粉蓝绿紫]色', 'i');
const negated = /(?:\b(?:not|no|without|missing|lacks?|absent|avoid|doesn’t|doesn't)\b|没有|无须|无需|缺少|不含|未见|不用|不需要|并非)/i;
const qualifier = new RegExp('^' + prefix, 'i');

function phrases(text: string) {
  const results: string[] = [];
  for (const clause of text.split(/[.!?;·。！？；]/)) {
    if (negated.test(clause)) continue;
    for (const pattern of [english, chinese]) {
      for (const match of clause.matchAll(pattern)) {
        const before = clause.slice(0, match.index);
        const rest = clause.slice(match.index + match[0].length);
        if (/[-/]\s*$/.test(before) || /^\s*(?:runner|shots?|icon|stand|interface|app|work|setup)\b/i.test(rest)) continue;
        // Ignore cinematography verbs, figurative nouns and terms used as settings.
        if (/\bcamera pans?$/i.test(match[0])) continue;
        if (/^camera$/i.test(match[0]) && (
          /(?:^|[\s-])(?:to|at|toward|facing|face|behind|into|past|off|in front of|smartphone)(?: the)?\s*$/i.test(before)
          || /^\s*(?:gradually|angle|settings?|movement|pans?|panning|framing|motion|position|view|mode|screen|speed|shakes?|moves?|tilts?|zooms?|pushes|pulls|glides|focus|focuses|rotates?|tracks?|recording|exposure)\b/i.test(rest)
        )) continue;
        if (/^beds?$/i.test(match[0]) && (/\b(?:lake|ground|river|flower|garden)\s*$/i.test(before)
          || /^\s+of\s+/i.test(rest))) continue;
        if (/^brushes$/i.test(match[0]) && /^\s+(?:her|his|hair|their|the)\b/i.test(rest)) continue;
        if (/^palette$/i.test(match[0]) && /^\s+\d/.test(rest)) continue;
        const phrase = match[0].trim();
        if (phrase.length <= 100) results.push(phrase[0].toUpperCase() + phrase.slice(1));
      }
    }
  }
  return results;
}

function family(label: string) {
  return label.toLowerCase().replace(qualifier, '').replace(/^(?:[白黑灰红黄粉蓝绿紫]色)+/, '')
    .replace(/(brush|box|lens)es$/, '$1').replace(/([^s])s$/, '$1')
    .replace(/^couch$/, 'sofa').replace(/^cushion$/, 'pillow').replace(/^bod(?:y|ie)$/, 'camera');
}

export function objectCandidates(card: Card): ObjectCandidate[] {
  if (card.depth !== 'full' || card.status !== 'done' || card.title_only) return [];
  const choices: ObjectCandidate[] = [];
  function collect(text: string, start: number | null, source: Omit<ObjectCandidate, 'label' | 'text'>) {
    if (!text || !source.time || start == null || !Number.isFinite(start) || start < 0
      || (card.video.duration != null && start >= card.video.duration)) return;
    for (const label of phrases(text)) {
      const key = family(label);
      const shade = label.match(color)?.[0].toLowerCase();
      const at = choices.findIndex(row => {
        const previous = row.label.match(color)?.[0].toLowerCase();
        return family(row.label) === key && (!previous || !shade || previous === shade);
      });
      const candidate = { ...source, label, text };
      if (at < 0) choices.push(candidate);
      // A more specific phrase carries its own proof, never the old frame.
      else if (shade && !color.test(choices[at].label) && (!choices[at].image || source.image)) choices[at] = candidate;
    }
  }
  card.frames.forEach((frame, i) => {
    if (frame.url) collect(frame.caption, frame.start_s, {
      time: frame.t, proof: 'f' + i, image: frame.url, url: frame.open_url,
    });
  });
  card.key_points.forEach((point, i) => {
    if (point.t) collect(point.text, point.start_s, { time: point.t, proof: 'p' + i, url: point.open_url });
  });
  return choices;
}

export function hasObjects(card: Card) {
  return objectCandidates(card).length > 0;
}

export function recommendObjects(card: Card) {
  if (card.guide || card.tool === 'compare' || card.type === 'workout' || card.type === 'recipe') return false;
  const items = objectCandidates(card);
  return items.length >= 2 && /(?:\b(?:room|bedroom|interior|gear|equipment|studio|set|setup|kit|makeup|broadcast|packing|tools|outfit|wardrobe|accessories|supplies)\b|布景|装备|器材|布置|室内|卧室|家具|客厅|化妆|清单|穿搭|工具|配件)/i.test([card.title, ...(card.entries ?? []).map(e => e.name)].join(' '));
}

export function restoreObjects(items: ObjectCandidate[], initial?: StudyPick) {
  const selected = new Set<number>();
  const names: Record<number, string> = {};
  if (initial?.kind === 'objects') {
    for (const line of initial.lines) {
      const index = items.findIndex(item => item.proof === line.proof && item.label === (line.original ?? line.label));
      if (index >= 0) {
        selected.add(index);
        names[index] = line.label;
      }
    }
  }
  return { selected, names };
}

export function objectPick(items: ObjectCandidate[], selected: Set<number>, names: Record<number, string>): StudyPick {
  const lines = items.flatMap(({ proof, label }, index) => {
    if (!selected.has(index)) return [];
    const name = names[index]?.trim() || label;
    return [{ label: name, proof, ...(name !== label && { original: label }) }];
  });
  return { kind: 'objects', title: lines.map(l => l.label).join(' · ').slice(0, 100), lines };
}
