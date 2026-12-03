import type { SupabaseClient } from '@supabase/supabase-js';
import type { Period } from './periods';

export type EpisodeFields = Period & { title: string; synopsis: string | null; storyline: string | null; season_id: string | null; rating: number | null };
export type Episode = EpisodeFields & { id: string; version: string; created_at: string; trashed_at: string | null };
export type EpisodeBase = Pick<Episode, 'id' | 'version' | 'trashed_at'>;
export type EpisodeCreation = { id: string; version: null };
export type Season = { id: string; name: string; created_at: string };
export type JournalData = { episodes: Episode[]; seasons: Season[]; currentSeasonId: string | null };
export interface EpisodeStore {
  load(): Promise<JournalData>;
  setCurrentSeason(id: string | null): Promise<string | null>;
  createSeason(name: string): Promise<Season>;
  renameSeason(id: string, name: string): Promise<Season | null>;
  deleteSeason(id: string): Promise<boolean>;
  save(fields: EpisodeFields, base: EpisodeBase | EpisodeCreation): Promise<Episode | null>;
  move(base: EpisodeBase, trash: boolean): Promise<Episode | null>;
  purge(base: EpisodeBase): Promise<boolean>;
}

export class SeasonInUse extends Error {
  name = 'SeasonInUse';
}
export class PhotoDeletionBlocked extends Error {}
export class EpisodeCreateConflict extends Error {
  constructor(readonly episode: Episode) { super('An episode already exists for this draft'); }
}

// An INSERT uses the draft UUID as its initial version. Every UPDATE rotates it.
export function matchesInitialSave(row: Episode, fields: EpisodeFields) {
  return !row.trashed_at && row.version === row.id && row.title === fields.title && row.synopsis === fields.synopsis &&
    row.storyline === fields.storyline && row.rating === fields.rating && row.season_id === fields.season_id && row.period_kind === fields.period_kind &&
    row.period_start === fields.period_start && row.period_end === fields.period_end;
}
const columns = 'id,version,title,synopsis,storyline,season_id,period_kind,period_start,period_end,trashed_at,rating,created_at';

export function createEpisodeStore(client: SupabaseClient, identity: string): EpisodeStore {
  const settings = () => client.from('canon_journal_settings');
  const seasons = () => client.from('canon_seasons');
  type Settings = { current_season_id: string | null };
  async function loadCurrentSeason() {
    const { data, error } = await settings().select('current_season_id').eq('owner_id', identity).maybeSingle<Settings>();
    if (error) throw error;
    return data?.current_season_id ?? null;
  }
  function episodes() { return client.from('canon_episodes'); }
  // Keyset paging avoids silently dropping overlap candidates at the API row cap.
  async function list<T extends { id: string }>(table: string, fields: string): Promise<T[]> {
    const rows: T[] = [];
    let after: string | undefined;
    while (true) {
      let query = client.from(table).select(fields).eq('owner_id', identity).order('id').limit(200);
      if (after) query = query.gt('id', after);
      const { data, error } = await query.returns<T[]>();
      if (error) throw error;
      if (data.length === 0) return rows;
      rows.push(...data);
      after = data.at(-1)!.id;
    }
  }
  async function update(base: EpisodeBase, fields: Partial<EpisodeFields> & { trashed_at?: string | null }, inTrash: boolean) {
    let query = episodes().update(fields).eq('owner_id', identity).eq('id', base.id).eq('version', base.version);
    query = inTrash ? query.not('trashed_at', 'is', null) : query.is('trashed_at', null);
    const { data, error } = await query.select(columns).maybeSingle<Episode>();
    if (error) throw error;
    return data;
  }
  return {
    async load() {
      const [episodes, seasons, currentSeasonId] = await Promise.all([
        list<Episode>('canon_episodes', columns), list<Season>('canon_seasons', 'id,name,created_at'), loadCurrentSeason(),
      ]);
      return { episodes, seasons, currentSeasonId };
    },
    async setCurrentSeason(id) {
      const { data, error } = await settings().upsert({ owner_id: identity, current_season_id: id }, { onConflict: 'owner_id' })
        .select('current_season_id').single<Settings>();
      if (error) throw error;
      return data.current_season_id;
    },
    async createSeason(name) {
      const { data, error } = await seasons().insert({ name, owner_id: identity }).select('id,name,created_at').single<Season>();
      if (error) throw error;
      return data;
    },
    async renameSeason(id, name) {
      const { data, error } = await seasons().update({ name }).eq('owner_id', identity).eq('id', id).select('id,name,created_at').maybeSingle<Season>();
      if (error) throw error;
      return data;
    },
    async deleteSeason(id) {
      // Both episodes (including Trash) and the current setting are protected by
      // restrictive FKs, even if a concurrent write happens after the UI check.
      const { data, error } = await seasons().delete().eq('owner_id', identity).eq('id', id).select('id');
      if (error?.code === '23001' || error?.code === '23503') throw new SeasonInUse();
      if (error) throw error;
      return data.length === 1;
    },
    async save(fields, base) {
      if (base.version !== null) return update(base, fields, false);
      const { data, error } = await episodes().insert({ ...fields, owner_id: identity, id: base.id, version: base.id })
        .select(columns).single<Episode>();
      if (!error) return data;
      if (error.code !== '23505') throw error;
      // Retrying a create never becomes an update. Look up only this owner's UUID
      // and confirm only the exact initial write; any other copy needs review.
      const existing = await episodes().select(columns).eq('owner_id', identity).eq('id', base.id).maybeSingle<Episode>();
      if (existing.error) throw existing.error;
      if (!existing.data) throw error;
      if (matchesInitialSave(existing.data, fields)) return existing.data;
      throw new EpisodeCreateConflict(existing.data);
    },
    move: (base, trash) => update(base, { trashed_at: trash ? new Date().toISOString() : null }, !trash),
    async purge(base) {
      const { data, error } = await episodes().delete().eq('owner_id', identity).eq('id', base.id)
        .eq('version', base.version).not('trashed_at', 'is', null).select('id');
      if (error?.code === '23001' || error?.code === '23503') throw new PhotoDeletionBlocked();
      if (error) throw error;
      return data.length === 1;
    },
  };
}
