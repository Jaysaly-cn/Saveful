// This opt-in diary never receives search terms, titles, media, links or note text.
export type TrialEvent = 'saved' | 'batch_saved' | 'import_failed' | 'timed' | 'notes' | 'caption' | 'title'
  | 'failed' | 'found' | 'guide_step' | 'plan_step';
export type Source = { id: number; created_at: string };
export type Diary = { enabled: boolean; days: Day[] };
type Day = { day: number; event: TrialEvent; source?: string; count: number };

export function localDay(now: Date) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
}

export function inTrial(diary: Diary, card: Source) {
  const source = JSON.stringify([card.id, card.created_at]);
  return diary.enabled && diary.days.some(d => d.event === 'saved' && d.source === source);
}

export function addEvent(diary: Diary, event: TrialEvent, card?: Source, now = new Date()): Diary {
  if (!diary.enabled) return diary;
  if (event !== 'import_failed' && event !== 'batch_saved') {
    if (!card?.id || !card.created_at) return diary;
    // Existing library content and sample tasks are excluded from first use.
    if (event === 'saved' ? inTrial(diary, card) : !inTrial(diary, card)) return diary;
  }
  const day = localDay(now);
  const source = card && JSON.stringify([card.id, card.created_at]);
  const old = diary.days.find(d => d.day === day && d.event === event && d.source === source);
  if (old && source) return diary;
  const days = old
    ? diary.days.map(d => d === old ? { ...d, count: d.count + 1 } : d)
    : [...diary.days, { day, event, source, count: 1 }];
  return { enabled: true, days: days.slice(-500) };
}

export function trialSummary({ days }: Diary) {
  const uses = days.filter(d => d.event === 'found' || d.event === 'guide_step' || d.event === 'plan_step');
  const first = uses[0]?.day;
  const repeat = uses.some(d => d.day > first && d.day <= first + 7 &&
    days.some(s => s.event === 'saved' && s.source === d.source && s.day < d.day));
  const count = (key: TrialEvent) => days.reduce((n, d) => n + (d.event === key ? d.count : 0), 0);
  const latest = new Map<string, TrialEvent>();
  for (const { source, event } of days) {
    if (source && ['timed', 'title', 'caption', 'notes', 'failed'].includes(event)) latest.set(source, event);
  }
  const outcomes = [...latest.values()];
  return { saved: count('saved'), failed: count('import_failed'), batches: count('batch_saved'),
    timed: outcomes.filter(e => e === 'timed').length,
    limited: outcomes.filter(e => ['title', 'caption', 'notes'].includes(e)).length,
    analysisFailed: outcomes.filter(e => e === 'failed').length,
    useDays: new Set(uses.map(d => d.day)).size, repeat };
}
