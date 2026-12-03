import type { SupabaseClient } from '@supabase/supabase-js';
import type { EpisodeBase } from './episodes';

export const PHOTO_LIMIT = 8;
export type Photo = {
  id: string; position: number | null; state: 'ready' | 'pending' | 'removing';
  is_cover: boolean; display_path: string; thumbnail_path: string;
};
export type PhotoChange = { operation: 'reserve' | 'publish' | 'remove' | 'sweep'; photo: string } |
  { operation: 'layout'; gallery_order: string[]; cover: string | null } | { operation: 'purge' };
export type PhotoSnapshot = { version: string; photos: Photo[]; photo_purge_started: boolean };
export interface PhotoStore {
  download(path: string, signal: AbortSignal): Promise<Blob>;
  upload(path: string, blob: Blob): Promise<void>;
  remove(photo: Photo): Promise<void>;
  change(base: EpisodeBase, operation: PhotoChange): Promise<PhotoSnapshot | null>;
}

export const readyPhotos = (photos: Photo[] = []) => photos.filter((p) => p.state === 'ready').sort((a, b) => a.position! - b.position!);
export function coverPhoto(photos?: Photo[]) {
  const ready = readyPhotos(photos);
  return ready.find((photo) => photo.is_cover) ?? ready[0];
}

export function createPhotoStore(client: SupabaseClient): PhotoStore {
  const files = () => client.storage.from('canon-episode-photos');
  return {
    async download(path, signal) {
      const { data, error } = await files().download(path, {}, { signal, cache: 'no-store' });
      if (error) throw error;
      return data;
    },
    async upload(path, blob) {
      const { error } = await files().upload(path, blob, { contentType: 'image/webp', cacheControl: '0', upsert: false });
      if (error) throw error;
    },
    async remove(photo) {
      const { error } = await files().remove([photo.display_path, photo.thumbnail_path]);
      if (error) throw error;
    },
    async change(base, operation) {
      const { data, error } = await client.rpc('canon_change_photos', { episode: base.id, revision: base.version, ...operation });
      if (error) throw error;
      return data;
    },
  };
}
