import type { SupabaseClient } from '@supabase/supabase-js';
import { createPhotoStore, type Photo, type PhotoStore } from './photos';
import { BackupError, createBackup, type BackupSnapshot } from './backup';
import { MAX_WEBP } from './backupZip';
import type { Period } from './periods';

export type EpisodeFields = Period & { title: string; synopsis: string | null; storyline: string | null; season_id: string | null; rating: number | null };
export type Episode = EpisodeFields & { id: string; version: string; created_at: string; trashed_at: string | null; photos?: Photo[]; photo_purge_started?: boolean };
export type EpisodeBase = Pick<Episode, 'id' | 'version' | 'trashed_at' | 'photos'>;
export type EpisodeCreation = { id: string; version: null };
export type Season = { id: string; name: string; created_at: string };
export type JournalData = { episodes: Episode[]; seasons: Season[]; currentSeasonId: string | null };
export interface EpisodeStore {
  photos?: PhotoStore;
  canBackup?(signal: AbortSignal): Promise<boolean>;
  backup?(signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>>;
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
const columns = 'id,version,title,synopsis,storyline,season_id,period_kind,period_start,period_end,trashed_at,rating,created_at,photo_purge_started,photos:canon_episode_photos(id,position,is_cover,state,display_path,thumbnail_path)';

export function createEpisodeStore(client: SupabaseClient, identity: string): EpisodeStore {
  const photos = createPhotoStore(client);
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
    photos,
    async canBackup(signal) {
      const { data, error } = await client.rpc('canon_can_backup').abortSignal(signal);
      return !error && data === true;
    },
    backup(signal) {
      return createBackup(async (signal) => {
        const { data, error } = await client.rpc('canon_backup_snapshot').abortSignal(signal);
        if (error?.code === '22023') throw new BackupError('This journal exceeds the Canon ZIP v1 limits. No ZIP was downloaded.');
        if (error || !data) throw new Error('Backup snapshot unavailable');
        return data as unknown as BackupSnapshot;
      }, async (episode, photo, variant, signal) => {
        const file = await photos.download(`${identity}/${episode}/${photo}/${variant}.webp`, signal);
        if (file.size > MAX_WEBP) throw new BackupError('A stored photo exceeds the backup size limit. No ZIP was downloaded.');
        return new Uint8Array(await file.arrayBuffer());
      }, signal);
    },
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
      const remove = () => seasons().delete().eq('owner_id', identity).eq('id', id).select('id');
      let { data, error } = await remove();
      // Imported journals and older clients can still have a default season.
      // Release only this exact pointer and only if its FK prevented the delete.
      if ((error?.code === '23001' || error?.code === '23503') &&
        error.message.includes('"canon_journal_settings_current_season_id_owner_id_fkey"')) {
        const { error: releaseError } = await settings().update({ current_season_id: null })
          .eq('owner_id', identity).eq('current_season_id', id);
        if (releaseError) throw releaseError;
        ({ data, error } = await remove());
      }
      // A concurrent episode (including Trash) still blocks the retry.
      if (error?.code === '23001' || error?.code === '23503') throw new SeasonInUse();
      if (error) throw error;
      return data?.length === 1;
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
      if (!base.trashed_at) return false;
      let revision = base;
      if (base.photos?.length) {
        const started = await photos.change(revision, { operation: 'purge' });
        if (!started) return false;
        revision = { ...revision, ...started };
        try {
          for (const photo of started.photos) {
            await photos.remove(photo);
            const result = await photos.change(revision, { operation: 'sweep', photo: photo.id });
            if (!result) return false;
            revision = { ...revision, ...result };
          }
        } catch { throw new PhotoDeletionBlocked(); }
      }
      const { data, error } = await episodes().delete().eq('owner_id', identity).eq('id', base.id)
        .eq('version', revision.version).not('trashed_at', 'is', null).select('id');
      if (error?.code === '23001' || error?.code === '23503') throw new PhotoDeletionBlocked();
      if (error) throw error;
      return data.length === 1;
    },
  };
}
