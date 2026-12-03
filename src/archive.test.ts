import { expect, it } from 'vitest';
import { episodeHref, orderEpisodes, rankEpisodes } from './archive';
import type { Episode } from './episodes';

function row(id: string, start: string | null, created: string, rating: number | null = null): Episode {
  return { id, title: id, period_start: start, period_end: start, period_kind: start ? 'day' : 'undated',
    created_at: created, rating, synopsis: null, storyline: null, season_id: null, version: id, trashed_at: null };
}

it('orders starts first, then creation instants (including sub-milliseconds), then UUIDs', () => {
  const morning = '2026-01-01T10:00:00.100002+01:00';
  const later = '2026-01-01T09:00:00.100003Z';
  const a = row('a', '2026-02-01', morning);
  const z = row('z', '2026-02-01', morning);
  const b = row('b', '2026-02-01', later);
  const c = row('c', '2026-01-01', later);
  const undated = row('u', null, morning);
  const rows = [b, undated, z, c, a];
  expect(orderEpisodes(rows).map(({ id }) => id)).toEqual(['c', 'a', 'z', 'b', 'u']);
  expect(episodeHref({ ...undated, season_id: 'other', period_start: c.period_start })).toBe(episodeHref(undated));
  expect(rows[0]).toBe(b);
});

it('ranks only live rated episodes, even from different seasons or unassigned', () => {
  const early = row('early', null, '2026-01-01T00:00:00Z', 8);
  const late = row('late', '2026-01-01', '2026-01-02T00:00:00Z', 8);
  expect(rankEpisodes([late, { ...early, rating: null }, { ...early, rating: 10, trashed_at: 'now' },
    { ...early, season_id: 'other' }, { ...late, id: 'best', rating: 9 }]).map(({ id }) => id)).toEqual(['best', 'early', 'late']);
});
