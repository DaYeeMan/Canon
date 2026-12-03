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
  let urlId = 0;
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:private-${++urlId}`);
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const store: PhotoStore = { download: vi.fn(async () => new Blob()), change: vi.fn(), upload: vi.fn(), remove: vi.fn() };
  const { rerender } = render(<PhotoStoreContext.Provider value={store}><EpisodePhotos photos={photos} episodeHref="#/episode/test" gallery={false} /></PhotoStoreContext.Provider>);
  await act(async () => {});
  expect(vi.mocked(store.download).mock.calls.map(([path]) => path)).toEqual(['one/thumbnail.webp', 'two/thumbnail.webp']);
  fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }));
  await act(async () => {});
  expect(vi.mocked(store.download).mock.calls.slice(2).map(([path]) => path).sort()).toEqual([
    'one/thumbnail.webp', 'two/display.webp', 'two/thumbnail.webp',
  ]);
  const displayUrl = screen.getByRole('img', { name: 'Photo 2' }).getAttribute('src');
  fireEvent.click(screen.getByRole('button', { name: 'Go to photo 1' }));
  await act(async () => {});
  expect(store.download).toHaveBeenLastCalledWith('one/display.webp', expect.any(AbortSignal));
  expect(revoke).toHaveBeenCalledWith(displayUrl);
  fireEvent.click(screen.getByRole('button', { name: 'Close photo viewer' }));
  expect(revoke).toHaveBeenCalledTimes(4); // Both display URLs and both filmstrip thumbnails.
  rerender(<PhotoStoreContext.Provider value={undefined}><EpisodePhotos photos={photos} episodeHref="#/episode/test" gallery={false} /></PhotoStoreContext.Provider>);
  expect(revoke.mock.calls.map(([url]) => url).sort()).toEqual(Array.from({ length: 6 }, (_, i) => `blob:private-${i + 1}`));
  expect(document.querySelector('img')).toBeNull();
  expect(create).toHaveBeenCalledTimes(6);
});

it('omits Photos entirely on a text-only episode', () => {
  render(<EpisodePhotos photos={[]} episodeHref="#/episode/test" gallery={false} />);
  expect(screen.queryByRole('heading')).toBeNull();
});

it('shows the episode title and selects any photo from its filmstrip without leaving the surface', () => {
  const episodePhotos = [...photos, ...Array.from({ length: 6 }, (_, i) => photo(`extra-${i}`, i + 3))];
  render(<EpisodePhotos photos={episodePhotos} episodeHref="#/episode/test" episodeTitle="Paper trails" gallery={false} />);
  const opener = screen.getByRole('button', { name: 'Open photo 2' });
  fireEvent.click(opener);
  const hash = window.location.hash;
  expect(screen.getByRole('heading', { name: 'Paper trails' })).toBeTruthy();
  expect(screen.getByText('Episode photos')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close photo viewer' }));
  const second = screen.getByRole('button', { name: 'Go to photo 2', current: true });
  const last = screen.getByRole('button', { name: 'Go to photo 8', current: false });
  const strip = screen.getByRole('list', { name: 'Photo filmstrip' }).parentElement!;
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 50));
  vi.spyOn(last, 'getBoundingClientRect').mockReturnValue(new DOMRect(230, 0, 44, 44));
  fireEvent.click(last);
  expect(strip.scrollLeft).toBe(74);
  expect(screen.getByText('Photo 8 of 8')).toBeTruthy();
  expect(last.getAttribute('aria-current')).toBe('true');
  expect(second.hasAttribute('aria-current')).toBe(false);
  expect((screen.getByRole('button', { name: 'Next photo' }) as HTMLButtonElement).disabled).toBe(true);
  expect(window.location.hash).toBe(hash);
  fireEvent.touchStart(last, { touches: [{ clientX: 20, clientY: 80 }] });
  fireEvent.touchEnd(last, { changedTouches: [{ clientX: 120, clientY: 82 }] });
  expect(screen.getByText('Photo 8 of 8')).toBeTruthy(); // Swiping the strip scrolls it, not the viewer.
  fireEvent.keyDown(last, { key: 'ArrowLeft' });
  expect(screen.getByRole('button', { name: 'Go to photo 7', current: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close photo viewer' }));
  expect(document.activeElement).toBe(opener);
});

it('moves filmstrip focus and selection together on arrow keys, starting from the focused thumbnail', () => {
  const episodePhotos = [...photos, photo('three', 3), photo('four', 4)];
  render(<EpisodePhotos photos={episodePhotos} episodeHref="#/episode/test" gallery />);
  fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }));
  const close = screen.getByRole('button', { name: 'Close photo viewer' });
  const first = screen.getByRole('button', { name: 'Go to photo 1' });
  const third = screen.getByRole('button', { name: 'Go to photo 3' });
  const fourth = screen.getByRole('button', { name: 'Go to photo 4' });
  const arrow = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
  arrow('ArrowRight');
  expect(document.activeElement).toBe(close);
  expect(third.getAttribute('aria-current')).toBe('true');
  first.focus(); // Simulate Tab reaching the first thumbnail while the third remains selected.
  arrow('ArrowLeft');
  expect(document.activeElement).toBe(first);
  expect(third.getAttribute('aria-current')).toBe('true');
  const second = screen.getByRole('button', { name: 'Go to photo 2' });
  const focusSecond = vi.spyOn(second, 'focus');
  arrow('ArrowRight');
  expect(document.activeElement).toBe(second);
  expect(focusSecond).toHaveBeenCalledWith({ preventScroll: true });
  expect(second.getAttribute('aria-current')).toBe('true');
  arrow('ArrowRight');
  expect(document.activeElement).toBe(third);
  expect(third.getAttribute('aria-current')).toBe('true');
  // jsdom does not synthesize native button activation from Enter.
  if (arrow('Enter')) fireEvent.click(document.activeElement!);
  expect(third.getAttribute('aria-current')).toBe('true');
  expect(screen.getByText('Photo 3 of 4')).toBeTruthy();
  const previous = screen.getByRole('button', { name: 'Previous photo' });
  previous.focus();
  arrow('ArrowRight');
  expect(document.activeElement).toBe(previous);
  expect(fourth.getAttribute('aria-current')).toBe('true');
});
