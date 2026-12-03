// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EpisodePhotos, PhotoStoreContext } from './EpisodePhotos';
import type { Photo, PhotoStore } from './photos';

const photo = (id: string, position: number): Photo => ({ id, position, state: 'ready', is_cover: false, thumbnail_path: `${id}/thumbnail.webp`, display_path: `${id}/display.webp` });
const photos = [photo('two', 2), photo('one', 1)];
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([false, true])('opens an ordered photo from gallery=%s and returns focus to its exact trigger', (gallery) => {
  render(<EpisodePhotos photos={photos} episodeHref="#/episode/test" gallery={gallery} />);
  if (!gallery) expect(screen.getByRole('link', { name: 'View all photos (2)' }).getAttribute('href')).toBe('#/episode/test/photos');
  const opener = screen.getByRole('button', { name: 'Open photo 2' });
  fireEvent.click(opener);
  const viewer = screen.getByRole('dialog', { name: 'Photo viewer' });
  expect(screen.getByText('Photo 2 of 2')).toBeTruthy();
  fireEvent.keyDown(viewer, { key: 'ArrowLeft' });
  expect(screen.getByText('Photo 1 of 2')).toBeTruthy();
  fireEvent.touchStart(viewer, { touches: [{ clientX: 120, clientY: 100 }] });
  fireEvent.touchEnd(viewer, { changedTouches: [{ clientX: 20, clientY: 104 }] });
  expect(screen.getByText('Photo 2 of 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }));
  expect(screen.getByText('Photo 1 of 2')).toBeTruthy();
  fireEvent.keyDown(viewer, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('loads canonical private variants and releases URLs on navigation and session change', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementationOnce(() => 'blob:thumb1').mockImplementationOnce(() => 'blob:thumb2').mockImplementationOnce(() => 'blob:display');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const store: PhotoStore = { download: vi.fn(async () => new Blob()), change: vi.fn(), upload: vi.fn(), remove: vi.fn() };
  const { rerender } = render(<PhotoStoreContext.Provider value={store}><EpisodePhotos photos={photos} episodeHref="#/episode/test" gallery={false} /></PhotoStoreContext.Provider>);
  await act(async () => {});
  expect(vi.mocked(store.download).mock.calls.map(([path]) => path)).toEqual(['one/thumbnail.webp', 'two/thumbnail.webp']);
  fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }));
  await act(async () => {});
  expect(store.download).toHaveBeenLastCalledWith('two/display.webp', expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('button', { name: 'Close photo viewer' }));
  expect(revoke).toHaveBeenCalledWith('blob:display');
  rerender(<PhotoStoreContext.Provider value={undefined}><EpisodePhotos photos={photos} episodeHref="#/episode/test" gallery={false} /></PhotoStoreContext.Provider>);
  expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual(['blob:display', 'blob:thumb1', 'blob:thumb2']);
  expect(document.querySelector('img')).toBeNull();
  expect(create).toHaveBeenCalledTimes(3);
});

it('omits Photos entirely on a text-only episode', () => {
  render(<EpisodePhotos photos={[]} episodeHref="#/episode/test" gallery={false} />);
  expect(screen.queryByRole('heading')).toBeNull();
});
