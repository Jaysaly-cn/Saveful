import type { Card } from './api';
import type { StudyPick } from './study';

type Source = {
  proof: string; time: string; seconds: number; text: string;
  image?: string; link?: string | null; reading?: string;
};
type Value = { name: string; value: string; source: Source };
export type SettingRow = { main: Value; conditions: Value[] };

function only(text: string, pattern: RegExp) {
  const values = new Set(Array.from(text.matchAll(pattern), m => m[1]));
  return values.size === 1 ? [...values][0] : undefined;
}

const aperture = (text: string) => only(text, /(?:^|[^a-z0-9])f\s*\/?\s*([1-9]\d?(?:\.\d+)?|0\.\d+)(?![\da-z]|\.\d)/gi);
const shutter = (text: string) => only(text, /(?:^|[^\d./])1\s*\/\s*([1-9]\d{0,5})(?![\d/]|[.-]\d|\s*-?\s*(?:inch|英寸|["″]))/gi);
const fixed = /aperture.{0,22}(?:fixed|constant|unchanged|locked)|(?:fixed|constant|locked) aperture|光圈.{0,12}(?:固定|不变|锁定)|固定光圈/i;

function readValues(source: Source, camera: boolean): Value[] {
  // A checked screen reading takes precedence over a caption describing a range.
  const text = (source.reading || source.text).normalize('NFKC').replace(/−/g, '-');
  const values: Value[] = [];
  const add = (name: string, value?: string) => { if (value) values.push({ name, value, source }); };
  if (/photographic styles?|photo styles?|摄影风格|照片风格|照片配置/i.test(text)) {
    add('Tone', only(text, /(?:tone|色调)\s*[:=]?\s*([+-]?\d{1,3})(?!\d|\.\d)/gi));
    add('Color', only(text, /(?:colou?r|颜色|色彩)\s*[:=]?\s*([+-]?\d{1,3})(?!\d|\.\d)/gi));
    add('Palette', only(text, /(?:palette|调色板)\s*[:=]?\s*([+-]?\d{1,3})(?!\d|\.\d)/gi));
    if (values.length >= 2) return values;
    return [];
  }
  if (!source.reading && !camera && !/shutter|exposure|camera settings?|快门|曝光|相机设置/i.test(text)) return [];
  if (/sensor size|inch sensor|英寸|mounting thread|equivalent|等效|supports? up to/i.test(text)) return [];
  const speed = shutter(text);
  if (speed && (source.reading || /shutter|快门|1\s*\/\s*\d+\s*(?:s\b|秒)/i.test(text))) add('Shutter', '1/' + speed + ' s');
  const f = aperture(text);
  if (f && (speed || source.reading || /aperture|光圈|f\s*\/\s*\d/i.test(text))) add('Aperture', 'f/' + f);
  add('ISO', only(text, /(?:\biso|感光度)\s*[:=]?\s*([1-9]\d{1,5})(?!\d|[.-]\d)/gi));
  const kelvin = only(text, /(?:white balance|wb|白平衡).{0,14}?([1-9]\d{3,4})\s*k\b/gi);
  if (kelvin) add('White balance', kelvin + ' K');
  return values;
}

export function settingRows(card: Card): SettingRow[] {
  if (card.status !== 'done' || card.depth !== 'full' || card.title_only) return [];
  const sources: Source[] = [];
  card.frames.forEach((f, i) => {
    if (f.url && f.t) sources.push({ proof: 'f' + i, time: f.t, seconds: f.start_s, text: f.caption || '',
      image: f.url, link: f.open_url, reading: f.reading?.trim() });
  });
  card.key_points.forEach((p, i) => {
    if (p.t && p.start_s != null && p.text) sources.push({ proof: 'p' + i, time: p.t, seconds: p.start_s,
      text: p.text, link: p.open_url });
  });
  const camera = /camera|dslr|photograph|shutter|aperture|相机|摄影|快门|光圈/i.test(card.title);
  const valid = sources.filter(s => Number.isFinite(s.seconds) && s.seconds >= 0
    && (card.video.duration == null || s.seconds < card.video.duration));
  const groups = valid.sort((a, b) => a.seconds - b.seconds).map(s => readValues(s, camera)).filter(g => g.length);
  const speeds = groups.filter(g => g[0].name === 'Shutter');
  const apertures = groups.flat().filter(v => v.name === 'Aperture');
  // Carry a condition across frames only when explicitly fixed and uncontested.
  const shared = speeds.length > 1 && new Set(apertures.map(a => a.value)).size === 1
    ? apertures.find(a => fixed.test(a.source.text) && aperture(a.source.text) === a.value.slice(2)) : undefined;
  const rows: SettingRow[] = [];
  for (const [main, ...conditions] of groups) {
    if (main.name === 'Aperture' && !conditions.length && (shared || /(?:between|from|从|至|到).{0,15}1\//i.test(main.source.text))) continue;
    if (main.name === 'Shutter' && shared && !conditions.some(c => c.name === 'Aperture')) conditions.unshift(shared);
    rows.push({ main, conditions });
  }
  return rows;
}

export const hasSettings = (card: Card) => settingRows(card).length > 0;
export function recommendSettings(card: Card) {
  if (card.guide || card.tool === 'compare') return false;
  const rows = settingRows(card);
  const seen = new Map<string, string>();
  for (const { main } of rows) {
    if (seen.has(main.name) && seen.get(main.name) !== main.value) return true;
    seen.set(main.name, main.value);
  }
  return false;
}

export function settingPick(row: SettingRow): StudyPick {
  const lines = [row.main, ...row.conditions].map(v => ({ proof: v.source.proof, label: v.name + ' · ' + v.value }));
  return { kind: 'settings', title: lines[0].label, lines };
}

export function initialSetting(rows: SettingRow[], initial?: StudyPick) {
  if (!initial) return 0;
  return rows.findIndex(row => {
    const pick = settingPick(row);
    return initial.kind === pick.kind && initial.lines.length === pick.lines.length
      && pick.lines.every((line, i) => initial.lines[i].proof === line.proof && initial.lines[i].label === line.label);
  });
}
