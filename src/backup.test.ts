import { expect, it, vi } from 'vitest';
import { createBackup, readBackup, type BackupManifest } from './backup';

const id = '00000000-0000-4000-8000-000000000001';
const manifest: BackupManifest = {
  version: 1, seasons: [{ id, name: 'Synthetic season', created_at: '2026-01-01T00:00:00.123456Z' }],
  settings: { current_season_id: id }, episodes: [{ id, title: 'Synthetic episode', synopsis: null, storyline: 'First\n\nSecond',
    season_id: id, created_at: '2026-01-01T00:00:00.123457Z', rating: 7.5,
    period_kind: 'undated', period_start: null, period_end: null, photos: [] }],
};
const source = () => ({ journal: manifest, revisions: { [id]: id } });
const build = (snapshot = source) => createBackup(async () => snapshot(), vi.fn(), new AbortController().signal);

it('round-trips structured data and readable text in a stored ZIP', async () => {
  const zip = await build();
  expect(new TextDecoder().decode(zip)).toContain('First\n\nSecond');
  expect(readBackup(zip).journal).toEqual(manifest);
});

it('rejects a changed revision even when the displayed data matches', async () => {
  let reads = 0;
  await expect(build(() => ({ ...source(), revisions: ++reads === 1 ? { [id]: id } : { [id]: 'changed' } }))).rejects.toThrow(/changed/i);
});

it('validates periods and ratings before constructing a backup', async () => {
  for (const patch of [{ rating: 7.55 }, { period_kind: 'week', period_start: '2026-01-06', period_end: '2026-01-12' },
    { title: '\u0000' }, { season_id: '00000000-0000-4000-8000-000000000002' }]) {
    await expect(build(() => ({ ...source(), journal: { ...manifest, episodes: [{ ...manifest.episodes[0], ...patch }] } } as ReturnType<typeof source>))).rejects.toThrow(/invalid/i);
  }
});

it('rejects damaged, truncated, or unsupported stored ZIP profiles', async () => {
  const zip = await build();
  expect(() => readBackup(zip.slice(0, -1))).toThrow(/zip/i);
  const damaged = zip.slice(); damaged[60] ^= 1;
  expect(() => readBackup(damaged)).toThrow(/zip/i);
  const compressed = zip.slice(); compressed[8] = 8;
  expect(() => readBackup(compressed)).toThrow(/compression/i);
});

// Synthetic RIFF chunks around a real 1×1 static picture. Metadata payloads
// are opaque to the container validator; the original bytes must survive ZIP.
const webp = Uint8Array.from(atob('UklGRi4AAABXRUJQVlA4ICIAAAAwAQCdASoBAAEAAgA0JaAAA3AA/uP/f//hWv60P7ecnQAA'), (ch) => ch.charCodeAt(0));
function chunk(tag: string, data: number[]) {
  const bytes = new Uint8Array(8 + data.length + data.length % 2);
  bytes.set(new TextEncoder().encode(tag));
  new DataView(bytes.buffer).setUint32(4, data.length, true);
  bytes.set(data, 8);
  return bytes;
}
function riff(...chunks: Uint8Array[]) {
  const bytes = new Uint8Array(12 + chunks.reduce((sum, c) => sum + c.length, 0));
  bytes.set(webp.subarray(0, 12));
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  let offset = 12;
  for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  return bytes;
}
const extended = (flags: number) => chunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const image = webp.subarray(12);
const icc = chunk('ICCP', [1, 2, 3]);
const exif = chunk('EXIF', [4, 5]);
const xmp = chunk('XMP ', [6]);

function buildWithMedia(display: Uint8Array, thumbnail = display) {
  const episode = { ...manifest.episodes[0], photos: [{ id, position: 1, is_cover: false, created_at: manifest.episodes[0].created_at }] };
  return createBackup(async () => ({ ...source(), journal: { ...manifest, episodes: [episode] } }),
    async (_episode, _photo, variant) => variant === 'display' ? display : thumbnail, new AbortController().signal);
}

it('preserves bounded extended static WebP metadata byte-for-byte in both stored variants', async () => {
  const display = riff(extended(0x2c), icc, image, exif, xmp);
  // Metadata and unknown chunks are allowed outside reconstruction order.
  const thumbnail = riff(extended(0x2c), xmp, icc, image, chunk('JUNK', []), exif);
  const { media } = readBackup(await buildWithMedia(display, thumbnail));
  expect(media.get(`photos/${id}/display.webp`)).toEqual(display);
  expect(media.get(`photos/${id}/thumbnail.webp`)).toEqual(thumbnail);
});

it('rejects inconsistent feature flags, invalid reconstruction order, extra images, and animation', async () => {
  for (const bad of [riff(extended(0), image, xmp), riff(extended(0x04), image), riff(extended(0x30), icc, image),
    riff(extended(0x20), image, icc), riff(extended(0x20), icc, icc, image), riff(image, extended(0)),
    riff(extended(0x40), image), riff(extended(0x02), image), riff(extended(0), chunk('ANIM', [0, 0, 0, 0, 0, 0]), image),
    riff(extended(0), image, image), riff(extended(0), image, chunk('ANMF', [0]))]) {
    await expect(buildWithMedia(bad, webp)).rejects.toThrow(/static WebP/i);
    await expect(buildWithMedia(webp, bad)).rejects.toThrow(/static WebP/i);
  }
});
