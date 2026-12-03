export const periodKinds = ['undated', 'day', 'week', 'month', 'custom'] as const;
export type PeriodKind = typeof periodKinds[number];
export type Period = { period_kind: PeriodKind; period_start: string | null; period_end: string | null };
const dayMs = 86_400_000;
const iso = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

function civilDay(text: string) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(text)) return NaN;
  const day = Date.parse(`${text}T00:00:00Z`) / dayMs;
  return Number.isFinite(day) && iso(day) === text ? day : NaN;
}

export function periodFor(kind: PeriodKind, selection: string, end: string): Period | null {
  if (kind === 'undated') return { period_kind: kind, period_start: null, period_end: null };
  let start = civilDay(kind === 'month' ? `${selection}-01` : selection);
  if (!Number.isFinite(start)) return null;
  let finish = start;
  if (kind === 'week') {
    start -= (new Date(start * dayMs).getUTCDay() + 6) % 7;
    finish = start + 6;
  } else if (kind === 'month') {
    const next = new Date(start * dayMs);
    next.setUTCMonth(next.getUTCMonth() + 1);
    finish = next.getTime() / dayMs - 1;
  } else if (kind === 'custom') finish = civilDay(end);
  if (!Number.isFinite(finish) || finish < start || !Number.isFinite(civilDay(iso(start))) || !Number.isFinite(civilDay(iso(finish)))) return null;
  return { period_kind: kind, period_start: iso(start), period_end: iso(finish) };
}

type CoverageRow = Pick<Period, 'period_start' | 'period_end'> & {
  id: string; season_id: string | null; title: string; trashed_at: string | null;
};

export function coverageFor(period: Period, season: string | null, id: string | null, episodes: CoverageRow[]) {
  const start = civilDay(period.period_start ?? '');
  const end = civilDay(period.period_end ?? '');
  const ranges: { start: number; end: number }[] = [];
  const titles: string[] = [];
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { covered: 0, total: 0, titles, dates: [] };
  for (const row of episodes) {
    if (row.id === id || row.trashed_at || row.season_id !== season) continue;
    const left = Math.max(start, civilDay(row.period_start ?? ''));
    const right = Math.min(end, civilDay(row.period_end ?? ''));
    if (left <= right) { ranges.push({ start: left, end: right }); titles.push(row.title); }
  }
  const union: typeof ranges = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = union.at(-1);
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else union.push(range);
  }
  return { covered: union.reduce((days, range) => days + range.end - range.start + 1, 0), total: end - start + 1, titles,
    dates: union.map((range) => ({ start: iso(range.start), end: iso(range.end) })) };
}

export function periodLabel(period: Period) {
  const { period_kind: kind, period_start: start, period_end: end } = period;
  if (!start || !end) return 'Undated';
  if (kind === 'month') return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`));
  return dateRange(start, end);
}

export const dateRange = (start: string, end: string) => start === end ? start : `${start} – ${end}`;
