import type { Episode, Season } from './episodes';

export const episodeRoot = '#/episode/';
export const episodeHref = (row: Episode) => episodeRoot + row.id;
export const ratingLabel = (rating: number | null) => rating === null ? 'Not rated' : `${rating}/10`;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type CreatedRow = Pick<Episode, 'id' | 'created_at'>;
function creationOrder(a: CreatedRow, b: CreatedRow) {
  // Postgres timestamps have microsecond precision; Date.parse preserves only milliseconds.
  const fraction = (value: string) => (value.match(/:\d{2}\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3);
  return Date.parse(a.created_at) - Date.parse(b.created_at) ||
    compare(fraction(a.created_at), fraction(b.created_at)) || compare(a.id, b.id);
}

export const orderSeasons = (seasons: Season[]) => [...seasons].sort(creationOrder);

export function orderEpisodes(rows: Episode[]) {
  return [...rows].sort((a, b) => {
    if (a.period_start === b.period_start) return creationOrder(a, b);
    if (a.period_start === null) return 1;
    if (b.period_start === null) return -1;
    return compare(a.period_start, b.period_start);
  });
}

export function rankEpisodes(rows: Episode[]) {
  return rows.filter((row): row is Episode & { rating: number } => !row.trashed_at && row.rating !== null)
    .sort((a, b) => b.rating - a.rating || creationOrder(a, b));
}

export function seasonChoices(seasons: Season[], rows: Episode[], currentId: string | null) {
  const named = orderSeasons(seasons);
  const unassigned = rows.some((row) => !row.trashed_at && row.season_id === null);
  const fallback = named.find(({ id }) => id === currentId) ?? named[0];
  return {
    named, unassigned,
    resolve(selection?: string | null) {
      if (selection === null && unassigned) return undefined;
      return named.find(({ id }) => id === selection) ?? fallback;
    },
  };
}
