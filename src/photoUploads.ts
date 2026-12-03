import type { Episode } from './episodes';
import type { PhotoStore } from './photos';

const MAX_INPUT = 32 * 1024 * 1024;
const MAX_OUTPUT = 5 * 1024 * 1024;
const variants = ['display', 'thumbnail'] as const;
type Variant = typeof variants[number];
export type QueuedPhoto = { id: string; file: File; done: Set<Variant>; failed?: boolean };
export class StalePhotos extends Error {}
export class PhotoWorkStopped extends Error {}

export async function resizePhoto(file: File): Promise<Record<Variant, Blob>> {
  if (!file.size || file.size > MAX_INPUT || file.type === 'image/svg+xml') throw new Error('Unsupported photo');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  async function encode(max: number, quality: number) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cannot resize photo');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (blob?.type !== 'image/webp' || !blob.size || blob.size > MAX_OUTPUT) throw new Error('Cannot encode WebP');
      return blob;
    } finally { canvas.width = canvas.height = 0; }
  }
  try { return { display: await encode(1920, 0.86), thumbnail: await encode(384, 0.8) }; }
  finally { bitmap.close(); }
}

export async function uploadQueuedPhoto<T extends Pick<Episode, 'id' | 'version' | 'trashed_at' | 'photos'>>(
  store: PhotoStore, start: T, job: QueuedPhoto, acknowledge: (row: T) => void, active: () => boolean, resize = resizePhoto,
): Promise<T> {
  function checkActive() { if (!active()) throw new PhotoWorkStopped(); }
  checkActive();
  let row = start;
  let photo = row.photos?.find(({ id }) => id === job.id);
  if (photo?.state === 'ready') return row; // A previous publish was confirmed on reload.
  if (photo?.state === 'removing') throw new Error('Photo removal is in progress');
  // A removed reservation loses both variants even when its UUID is reused.
  if (!photo) job.done.clear();
  const blobs = job.done.size < variants.length ? await resize(job.file) : undefined;
  checkActive();
  if (!photo) {
    const result = await store.change(row, { operation: 'reserve', photo: job.id });
    if (!result) throw new StalePhotos();
    row = { ...row, ...result };
    acknowledge(row);
    checkActive();
    photo = result.photos.find(({ id }) => id === job.id);
    if (!photo) throw new Error('Missing photo reservation');
  }
  for (const variant of variants) {
    checkActive();
    if (job.done.has(variant)) continue;
    try {
      await store.upload(variant === 'display' ? photo.display_path : photo.thumbnail_path, blobs![variant]);
      job.done.add(variant);
    } catch { /* An upload response can be lost. Publication verifies both immutable objects. */ }
  }
  checkActive();
  const result = await store.change(row, { operation: 'publish', photo: job.id });
  if (!result) throw new StalePhotos();
  row = { ...row, ...result };
  acknowledge(row);
  return row;
}
