import { expect, it } from 'vitest';
import { periodFor, coverageFor, periodLabel, dateRange } from './periods';

it('resolves optional periods to inclusive civil dates, including Sunday and leap February', () => {
  expect(periodFor('undated', '', '')).toEqual({ period_kind: 'undated', period_start: null, period_end: null });
  expect(periodFor('day', '2026-03-15', '')).toMatchObject({ period_start: '2026-03-15', period_end: '2026-03-15' });
  expect(periodFor('week', '2026-03-15', '')).toMatchObject({ period_start: '2026-03-09', period_end: '2026-03-15' });
  expect(periodFor('month', '2024-02', '')).toMatchObject({ period_start: '2024-02-01', period_end: '2024-02-29' });
  expect(periodFor('custom', '2026-03-09', '2026-03-11')).toMatchObject({ period_start: '2026-03-09', period_end: '2026-03-11' });
  expect(periodFor('custom', '2026-03-11', '2026-03-09')).toBeNull();
  expect(periodFor('day', '2026-02-30', '')).toBeNull();
});

it('clips and unions overlapping days, ignoring other seasons, self, and Trash', () => {
  const period = periodFor('week', '2026-03-15', '')!;
  const row = (id: string, start: string, end: string, season_id: string | null = 's', trashed_at: string | null = null) =>
    ({ id, title: id, period_start: `2026-03-${start}`, period_end: `2026-03-${end}`, season_id, trashed_at });
  const rows = [row('left', '01', '11'), row('middle', '10', '13'), row('self', '09', '15'),
    row('trash', '09', '15', 's', 'deleted'), row('other', '09', '15', 't'), row('unassigned', '09', '15', null)];
  expect(coverageFor(period, 's', 'self', rows)).toMatchObject({ covered: 5, total: 7, titles: ['left', 'middle'] });
  expect(coverageFor(period, 's', 'self', [...rows, row('tail', '14', '16')])).toMatchObject({ covered: 7, total: 7 });
  expect(coverageFor(period, null, null, rows)).toMatchObject({ covered: 7, total: 7, titles: ['unassigned'] });
  expect(coverageFor(periodFor('month', '2026-03', '')!, 's', 'self', rows)).toMatchObject({ covered: 13, total: 31 });
  expect(coverageFor(periodFor('day', '2026-03-12', '')!, 's', 'self', rows)).toMatchObject({ covered: 1, total: 1, titles: ['middle'] });
});

it('formats civil periods in en-US without flattening month precision or redundant date parts', () => {
  expect(periodLabel(periodFor('day', '2026-03-17', '')!)).toBe('March 17, 2026');
  expect(periodLabel(periodFor('custom', '2026-03-17', '2026-03-23')!)).toBe('March 17–23, 2026');
  expect(periodLabel(periodFor('week', '2026-03-17', '')!)).toBe('March 16–22, 2026');
  expect(periodLabel(periodFor('month', '2026-03', '')!)).toBe('March 2026');
  expect(periodLabel(periodFor('undated', '', '')!)).toBe('Undated');
  expect(dateRange('2026-03-28', '2026-04-03')).toBe('March 28 – April 3, 2026');
  expect(dateRange('2026-12-30', '2027-01-02')).toBe('December 30, 2026 – January 2, 2027');
});
