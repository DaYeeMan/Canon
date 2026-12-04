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

// Keep calendar navigation in the same civil-date domain as saved periods.
function boundedISO(day: number) {
  const date = iso(day);
  return Number.isFinite(civilDay(date)) ? date : null;
}

export function shiftCalendarDate(date: string, offset: number) {
  const day = civilDay(date);
  return Number.isFinite(day) ? boundedISO(day + offset) : null;
}

export function shiftCalendarMonth(month: string, offset: number) {
  const date = new Date(civilDay(`${month}-01`) * dayMs);
  if (!Number.isFinite(date.getTime())) return null;
  date.setUTCMonth(date.getUTCMonth() + offset);
  return boundedISO(date.getTime() / dayMs)?.slice(0, 7) ?? null;
}

export function calendarDays(month: string) {
  const start = civilDay(`${month}-01`);
  if (!Number.isFinite(start)) return [];
  const monday = start - (new Date(start * dayMs).getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => boundedISO(monday + i));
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

export function coverageFor(period: Pick<Period, 'period_start' | 'period_end'>, season: string | null, id: string | null, episodes: CoverageRow[]) {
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

const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const monthOf = (date: string) => monthName.format(new Date(`${date}T00:00:00Z`));
const dayOf = (date: string) => Number(date.slice(8));
const yearOf = (date: string) => Number(date.slice(0, 4));

export function periodLabel(period: Period) {
  const { period_kind: kind, period_start: start, period_end: end } = period;
  if (!start || !end) return 'Undated';
  if (kind === 'month') return `${monthOf(start)} ${yearOf(start)}`;
  return dateRange(start, end);
}

// Also used for covered civil dates; that UI always describes actual days, not month precision.
export function dateRange(start: string, end: string) {
  const first = `${monthOf(start)} ${dayOf(start)}`;
  const year = yearOf(start);
  if (start === end) return `${first}, ${year}`;
  if (start.slice(0, 7) === end.slice(0, 7)) return `${first}–${dayOf(end)}, ${year}`;
  const last = `${monthOf(end)} ${dayOf(end)}, ${yearOf(end)}`;
  return `${first}${year === yearOf(end) ? '' : `, ${year}`} – ${last}`;
}
