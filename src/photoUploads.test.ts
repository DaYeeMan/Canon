import { expect, it, vi } from 'vitest';
import { resizePhoto, uploadQueuedPhoto, type QueuedPhoto } from './photoUploads';
import type { Photo, PhotoStore } from './photos';

const photo: Photo = { id: 'p', position: 1, is_cover: false, state: 'pending', display_path: 'owner/episode/p/display.webp', thumbnail_path: 'owner/episode/p/thumbnail.webp' };
const base = { id: 'episode', version: 'text', trashed_at: null, photos: [] as Photo[] };
const webp = new Blob(['converted'], { type: 'image/webp' });

it('retries only the failed variant with the same reservation and confirms publication', async () => {
  const source = new File(['synthetic'], 'test.jpg', { type: 'image/jpeg' });
  const job: QueuedPhoto = { id: 'p', file: source, done: new Set() };
  const change = vi.fn<PhotoStore['change']>().mockResolvedValueOnce({ version: 'reserved', photos: [photo], photo_purge_started: false })
    .mockRejectedValueOnce(new Error('missing variant')).mockResolvedValueOnce({ version: 'published', photos: [{ ...photo, state: 'ready' }], photo_purge_started: false });
  const upload = vi.fn<PhotoStore['upload']>().mockResolvedValueOnce().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce();
  const store = { upload, change, remove: vi.fn(), download: vi.fn() };
  const resize = vi.fn(async () => ({ display: webp, thumbnail: webp }));
  let revision = base;
  const ack = (next: typeof base) => { revision = next; };
  await expect(uploadQueuedPhoto(store, base, job, ack, () => true, resize)).rejects.toThrow('missing variant');
  expect(revision.version).toBe('reserved');
  await expect(uploadQueuedPhoto(store, revision, job, ack, () => true, resize)).resolves.toMatchObject({ version: 'published' });
  expect(upload.mock.calls).toEqual([[photo.display_path, webp], [photo.thumbnail_path, webp], [photo.thumbnail_path, webp]]);
  expect(change.mock.calls.map(([, op]) => op.operation)).toEqual(['reserve', 'publish', 'publish']);
});

it('encodes two bounded WebP variants from pixels and closes the decoded image', async () => {
  const close = vi.fn();
  const drawImage = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: vi.fn((cb, type) => cb(new Blob(['encoded'], { type }))) };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4000, height: 2000, close })));
  vi.stubGlobal('document', { createElement: () => canvas });
  try {
    const result = await resizePhoto(new File(['input'], 'synthetic.jpg', { type: 'image/jpeg' }));
    expect(result.display.type).toBe('image/webp');
    expect(result.thumbnail.type).toBe('image/webp');
    expect(drawImage.mock.calls.map((args) => args.slice(3))).toEqual([[1920, 960], [384, 192]]);
    expect(close).toHaveBeenCalledOnce();
    canvas.toBlob.mockImplementationOnce((cb) => cb(new Blob(['wrong type'], { type: 'image/png' })));
    await expect(resizePhoto(new File(['input'], 'synthetic.jpg', { type: 'image/jpeg' }))).rejects.toThrow('WebP');
  } finally { vi.unstubAllGlobals(); }
});

it('resizes again and uploads both variants when the previous reservation was removed', async () => {
  const job: QueuedPhoto = { id: 'p', file: new File(['synthetic'], 'test.jpg'), done: new Set(['display', 'thumbnail']) };
  const upload = vi.fn<PhotoStore['upload']>().mockResolvedValue();
  const change = vi.fn<PhotoStore['change']>().mockResolvedValueOnce({ version: 'reserved-again', photos: [photo], photo_purge_started: false })
    .mockImplementationOnce(async () => {
      if (upload.mock.calls.length !== 2) throw new Error('The replacement reservation is missing files');
      return { version: 'published', photos: [{ ...photo, state: 'ready' }], photo_purge_started: false };
    });
  const resize = vi.fn(async () => ({ display: webp, thumbnail: webp }));
  await expect(uploadQueuedPhoto({ change, upload, download: vi.fn(), remove: vi.fn() }, base, job, vi.fn(), () => true, resize))
    .resolves.toMatchObject({ version: 'published' });
  expect(resize).toHaveBeenCalledOnce();
  expect(upload.mock.calls).toEqual([[photo.display_path, webp], [photo.thumbnail_path, webp]]);
});
