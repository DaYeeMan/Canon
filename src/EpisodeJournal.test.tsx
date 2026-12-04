// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import type { CanonAuth } from './auth';
import { EpisodeCreateConflict, matchesInitialSave, type Episode, type EpisodeStore, type Season } from './episodes';
import type { Photo, PhotoStore } from './photos';
import { createLocationStore } from './location';

const button = (name: string) => screen.getByRole('button', { name });
const periodTrigger = () => screen.getByRole('button', { name: /^Period:/ });
const picker = () => screen.getByRole('dialog', { name: 'Episode period' });
const pickButton = (name: string | RegExp) => within(picker()).getByRole('button', { name });
const openPeriod = () => fireEvent.click(periodTrigger());
function enterPeriod(kind: string, label: string, text: string) {
  openPeriod();
  fireEvent.click(pickButton(kind));
  fireEvent.click(within(picker()).getByText('Enter dates'));
  change(label, text);
}
function pickDay(text: string) {
  enterPeriod('Day', 'Day', text);
  fireEvent.click(pickButton('Apply day'));
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const value = (label: string) => (screen.getByLabelText(label, { exact: true }) as HTMLInputElement).value;
function setup(hash = '#/', initial: Episode[] = [], initialSeasons: Season[] = [{ id: 's', name: 'Small Hours', created_at: '2026-01-01T00:00:00Z' }], current: string | null = null, photos?: PhotoStore) {
  window.history.replaceState(null, '', `/${hash}`);
  let notify!: (identity: string | null) => void;
  let rows = [...initial];
  let sequence = 0;
  let seasons = [...initialSeasons];
  const store: EpisodeStore = {
    photos,
    load: vi.fn(async () => ({ episodes: [...rows], seasons: [...seasons], currentSeasonId: current })),
    setCurrentSeason: vi.fn(async (id) => { current = id; return id; }),
    createSeason: vi.fn(async (name) => { const season = { id: 'added', name, created_at: '2026-03-01T00:00:00Z' }; seasons.push(season); return season; }),
    renameSeason: vi.fn(async (id, name) => {
      const season = { ...seasons.find((entry) => entry.id === id)!, name }; seasons = seasons.map((entry) => entry.id === id ? season : entry); return season;
    }),
    deleteSeason: vi.fn(async (id) => { seasons = seasons.filter((season) => season.id !== id); return true; }),
    save: vi.fn(async (fields, base) => {
      const existing = rows.find((row) => row.id === base.id);
      if (base.version === null && existing) {
        if (matchesInitialSave(existing, fields)) return existing;
        throw new EpisodeCreateConflict(existing);
      }
      if (base.version !== null && (!existing || existing.version !== base.version || existing.trashed_at)) return null;
      if (fields.season_id && !seasons.some(({ id }) => id === fields.season_id)) throw { code: '23503' };
      const next = { ...existing, ...fields, created_at: existing?.created_at ?? original.created_at, id: base.id, version: base.version === null ? base.id : String(++sequence), trashed_at: null };
      rows = [...rows.filter((row) => row.id !== next.id), next];
      return next;
    }),
    move: vi.fn(async (base, trash) => {
      const next = { ...base, trashed_at: trash ? '2026-12-03' : null, version: String(++sequence) };
      rows = rows.map((row) => row.id === base.id ? next : row);
      return next;
    }),
    purge: vi.fn(async (base) => { rows = rows.filter((row) => row.id !== base.id); return true; }),
  };
  const auth: CanonAuth = {
    mfaFactor: vi.fn(), enrollMfa: vi.fn(), verifyMfa: vi.fn(),
    subscribe(listener) { notify = listener; listener('owner'); return () => {}; },
    journal: (id) => id === 'owner' ? store : { ...store, load: async () => ({ episodes: [], seasons: [], currentSeasonId: null }) },
    signIn: vi.fn(), signOut: vi.fn(), requestReset: vi.fn(), verifyRecovery: vi.fn(),
  };
  const mount = () => render(<App auth={auth} location={createLocationStore()} />);
  const go = async (next: string) => act(() => {
    window.history.replaceState(null, '', `/${next}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  return { view: mount(), mount, go, store, identity: (id: string | null) => act(() => notify(id)), changeRemote: (row: Episode) => { rows = [row]; } };
}
const original: Episode = { id: 'first', title: 'Original', synopsis: null, storyline: null, season_id: null,
  period_kind: 'undated', period_start: null, period_end: null, trashed_at: null, version: 'old', rating: null, created_at: '2026-01-01T00:00:00Z' };

beforeEach(() => {
  localStorage.clear();
  // jsdom lacks the native dialog methods. Real focus trapping and backdrop are checked in Chromium.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});
afterEach(cleanup);

it('searches live episode titles and overlapping dates across seasons without exposing Trash', async () => {
  const bounds = { period_start: '2024-02-01', period_end: '2024-02-29' };
  const app = setup('#/', [
    { ...original, id: 'month', title: 'First garden', season_id: 's', period_kind: 'month', ...bounds },
    { ...original, id: 'week', title: 'Winter ferry', period_kind: 'week', period_start: '2024-02-19', period_end: '2024-02-25' },
    { ...original, id: 'undated', title: 'An unfinished list' },
    { ...original, id: 'trash', title: 'Trashed garden', period_kind: 'month', ...bounds, trashed_at: '2024-03-01' },
  ]);
  const trigger = await screen.findByRole('button', { name: 'Search for episode' });
  const heading = screen.getByRole('heading', { name: 'Episodes' });
  expect(heading.parentElement?.lastElementChild).toBe(trigger);
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Find an episode' });
  const inside = within(dialog);
  change('Search episode titles', 'UNFINISHED');
  expect(inside.getByRole('button', { name: /An unfinished list/ })).toBeTruthy();
  expect(inside.queryByRole('button', { name: /Winter ferry/ })).toBeNull();
  change('Search episode titles', '');
  // Walk from the current month to the fixture range using the existing calendar controls.
  const now = new Date();
  const offset = (now.getFullYear() - 2024) * 12 + now.getMonth() - 1;
  for (let i = 0; i < Math.abs(offset); i++) fireEvent.click(inside.getByRole('button', { name: offset > 0 ? 'Previous month' : 'Next month' }));
  fireEvent.click(inside.getByRole('button', { name: 'February 21, 2024, 2 episodes' }));
  expect(dialog.querySelectorAll('.episode-search-coverage path')).toHaveLength(2);
  expect(inside.getByRole('button', { name: /Winter ferry/ })).toBeTruthy();
  change('Search episode titles', 'garden');
  expect(inside.queryByRole('button', { name: /Winter ferry|Trashed garden|unfinished/ })).toBeNull();
  fireEvent.click(inside.getByRole('button', { name: /First garden/ }));
  expect(inside.getByRole('link', { name: 'Open episode' }).getAttribute('href')).toBe('#/episode/month');
  fireEvent.click(inside.getByRole('button', { name: 'Back to search' }));
  expect(document.activeElement).toBe(inside.getByRole('button', { name: /First garden/ }));
  expect(value('Search episode titles')).toBe('garden');
  fireEvent.click(inside.getByRole('button', { name: 'Close episode search' }));
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(app.store.load).toHaveBeenCalledTimes(1);
});

it('uses the selected private cover in the episode header and shows its live season number above the title', async () => {
  const makePhoto = (id: string, position: number, is_cover: boolean): Photo => ({
    id, position, is_cover, state: 'ready', thumbnail_path: `${id}/thumb`, display_path: `${id}/display`,
  });
  const download = vi.fn(async (path: string) => new Blob([path]));
  const photos: PhotoStore = { download, upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  const row = { ...original, season_id: 's', synopsis: 'A synthetic synopsis.', photos: [makePhoto('first-photo', 1, false), makePhoto('cover', 2, true)] };
  const createURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  Object.defineProperties(URL, { createObjectURL: { configurable: true, value: () => 'blob:cover' },
    revokeObjectURL: { configurable: true, value: vi.fn() } });
  try {
    const app = setup('#/episode/first', [row,
      { ...original, id: 'gone', season_id: 's', period_kind: 'day', period_start: '2025-01-01', period_end: '2025-01-01', trashed_at: '2026-01-01' },
      { ...original, id: 'dated', title: 'An earlier episode', season_id: 's', period_kind: 'day', period_start: '2026-01-01', period_end: '2026-01-01' },
      { ...original, id: 'elsewhere' },
    ], undefined, null, photos);
    const heading = await screen.findByRole('heading', { name: 'Original', level: 1 });
    expect(heading.previousElementSibling?.textContent).toBe('Episode 02');
    const cover = app.view.container.querySelector('.detail-cover');
    await waitFor(() => expect(cover?.querySelector('img')?.getAttribute('src')).toBe('blob:cover'));
    expect(download.mock.calls.map(([path]) => path).sort()).toEqual(['cover/thumb', 'cover/thumb', 'first-photo/thumb']);
    expect(within(screen.getByRole('complementary', { name: 'Episode metadata' })).getByText('Small Hours')).toBeTruthy();
    await app.go('#/episode/dated');
    expect((await screen.findByRole('heading', { name: 'An earlier episode' })).previousElementSibling?.textContent).toBe('Episode 01');
    expect(app.view.container.querySelector('.detail-cover')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Photos' })).toBeNull();
  } finally {
    cleanup();
    if (createURL) Object.defineProperty(URL, 'createObjectURL', createURL); else Reflect.deleteProperty(URL, 'createObjectURL');
    if (revokeURL) Object.defineProperty(URL, 'revokeObjectURL', revokeURL); else Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

it('dismisses journal success notifications automatically, with a fresh duration for each notice', async () => {
  setup('#/seasons', [], []);
  await screen.findByRole('heading', { name: 'Manage seasons' });
  vi.useFakeTimers();
  try {
    change('New season name', 'Synthetic season');
    await act(async () => { fireEvent.click(button('Create season')); });
    expect(screen.getByRole('status').textContent).toBe('Season created.');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    change('Season to manage', 'added');
    change('Season name', 'New name');
    await act(async () => { fireEvent.click(button('Rename season')); });
    expect(screen.getByRole('status').textContent).toBe('Season renamed.');
    await act(async () => vi.advanceTimersByTimeAsync(3999));
    expect(screen.getByRole('status').textContent).toBe('Season renamed.');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(screen.queryByText('Season renamed.')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('saves title-only, reopens in a new mount, then trashes, restores and explicitly purges', async () => {
  const app = setup('#/new');
  await screen.findByLabelText('Title');
  change('Title', 'New entry');
  fireEvent.click(button('Save'));
  await screen.findByText('Saved.');
  app.view.unmount();
  localStorage.clear();
  const savedId = vi.mocked(app.store.save).mock.calls[0][1].id;
  window.history.replaceState(null, '', `/#/edit/${savedId}`);
  app.mount();
  await screen.findByDisplayValue('New entry');
  expect(periodTrigger().textContent).toContain('Undated');
  fireEvent.click(button('Move to Trash'));
  await screen.findByText('Moved to Trash.');
  expect(screen.queryByText('New entry')).toBeNull();
  await app.go('#/trash');
  fireEvent.click(button('Restore'));
  await screen.findByText('Restored.');
  await app.go(`#/edit/${savedId}`);
  fireEvent.click(button('Move to Trash'));
  await screen.findByText('Moved to Trash.');
  await app.go('#/trash');
  fireEvent.click(button('Delete permanently'));
  expect(app.store.purge).not.toHaveBeenCalled();
  fireEvent.click(button('Confirm permanent deletion'));
  await screen.findByText('Permanently deleted.');
  expect(screen.queryByText('New entry')).toBeNull();
});

it('shows advisory coverage and saves an overlapping range, text, and season', async () => {
  const reserved: Episode = { ...original, id: 'reserved', title: 'Reserved', season_id: 's', period_kind: 'day', period_start: '2026-03-12', period_end: '2026-03-12' };
  const app = setup('#/new', [reserved]);
  await screen.findByLabelText('Title');
  change('Title', 'Backfill');
  change('Episode Synopsis', 'Short');
  change('Storyline', 'First\n\nSecond');
  change('Season', 's');
  enterPeriod('Week', 'Day in week', '2026-03-15');
  expect(pickButton('March 12, 2026, covered by an episode').getAttribute('aria-pressed')).toBe('true');
  expect(within(picker()).getByText(/partial coverage: 1 of 7 days/i)).toBeTruthy();
  expect(within(picker()).getByText('Reserved')).toBeTruthy();
  fireEvent.click(pickButton('Apply week'));
  expect(app.store.save).not.toHaveBeenCalled();
  expect(screen.getByText(/partial coverage: 1 of 7 days/i)).toBeTruthy();
  expect(screen.getByText('Reserved')).toBeTruthy();
  fireEvent.click(button('Save anyway'));
  await screen.findByText('Saved.');
  expect(app.store.save).toHaveBeenCalledWith(expect.objectContaining({ synopsis: 'Short', storyline: 'First\n\nSecond', season_id: 's', period_kind: 'week', period_start: '2026-03-09', period_end: '2026-03-15' }), expect.objectContaining({ id: expect.any(String), version: null }));
});

it('recovers an identity-scoped draft, rejects a stale save, and supports deliberate carry-over', async () => {
  const app = setup('#/edit/first', [original]);
  await screen.findByDisplayValue('Original');
  change('Title', 'My draft');
  pickDay('2026-01-02');
  await app.identity('other');
  await screen.findByText('Episode not found.');
  expect(screen.queryByDisplayValue('My draft')).toBeNull();
  await app.identity('owner');
  await screen.findByDisplayValue('My draft');
  app.changeRemote({ ...original, title: 'Newer title', storyline: 'Newer text', version: 'newer' });
  fireEvent.click(button('Save'));
  await screen.findByText('Newer title');
  expect(value('Title')).toBe('My draft');
  expect(periodTrigger().textContent).toContain('January 2, 2026');
  expect(screen.getByText('Newer text')).toBeTruthy();
  fireEvent.click(button('Start from newer copy'));
  expect(value('Title')).toBe('Newer title');
  expect(screen.getByText('My draft')).toBeTruthy();
  expect(screen.getByText('January 2, 2026')).toBeTruthy();
  expect(periodTrigger().textContent).toContain('Undated');
  change('Title', 'Intentional carry-over');
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Intentional carry-over', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Intentional carry-over' }), expect.objectContaining({ version: 'newer' }));
});

const draftKey = (id: string | null, identity = 'owner') => `canon:draft:${JSON.stringify([JSON.stringify(['', identity]), id])}`;

it('cancels without rewriting the draft, applies only to the editor, and restores a civil week after remount', async () => {
  const saved = { ...original, ...date('2026-03-12') };
  const app = setup('#/edit/first', [saved]);
  await screen.findByDisplayValue('Original');
  change('Title', 'Draft title');
  const before = localStorage.getItem(draftKey('first'));
  openPeriod();
  expect(document.activeElement).toBe(pickButton('Day'));
  expect(pickButton('March 12, 2026').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(pickButton('March 13, 2026'));
  fireEvent.click(pickButton('Cancel'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(periodTrigger());
  expect(periodTrigger().textContent).toContain('March 12, 2026');
  expect(localStorage.getItem(draftKey('first'))).toBe(before);
  openPeriod();
  fireEvent.click(pickButton('Week'));
  fireEvent.click(pickButton('March 15, 2026'));
  fireEvent(picker(), new Event('cancel', { cancelable: true }));
  expect(document.activeElement).toBe(periodTrigger());
  expect(localStorage.getItem(draftKey('first'))).toBe(before);
  openPeriod();
  fireEvent.click(pickButton('Week'));
  fireEvent.click(pickButton('March 15, 2026'));
  expect(within(picker()).getByText('March 9–15, 2026')).toBeTruthy();
  fireEvent.click(pickButton('Apply week'));
  expect(app.store.save).not.toHaveBeenCalled();
  expect((await app.store.load()).episodes).toEqual([saved]);
  expect(document.activeElement).toBe(periodTrigger());
  app.view.unmount();
  app.mount();
  await screen.findByText(/draft recovered/i);
  expect(periodTrigger().textContent).toContain('March 9–15, 2026');
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Draft title', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Draft title',
    period_kind: 'week', period_start: '2026-03-09', period_end: '2026-03-15' }), expect.objectContaining({ version: saved.version }));
});

it('validates custom dates, shows a fully covered leap month, and can apply Undated without saving', async () => {
  const month = { period_kind: 'month' as const, period_start: '2024-02-01', period_end: '2024-02-29' };
  const app = setup('#/edit/first', [{ ...original, ...date('2024-02-15') }, { ...original, ...month, id: 'busy', title: 'Already here' }]);
  await screen.findByDisplayValue('Original');
  enterPeriod('Custom range', 'Start date', '2024-02-29');
  expect((pickButton('Apply range') as HTMLButtonElement).disabled).toBe(true);
  change('End date', '2024-02-28');
  expect((pickButton('Apply range') as HTMLButtonElement).disabled).toBe(true);
  expect(within(picker()).getByText(/end date cannot be before/i)).toBeTruthy();
  change('End date', '2024-03-02');
  fireEvent.click(pickButton('Apply range'));
  expect(periodTrigger().textContent).toContain('February 29 – March 2, 2024');
  openPeriod();
  fireEvent.click(pickButton('Month'));
  fireEvent.click(pickButton(/Select February 2024/));
  expect(within(picker()).getByText(/full coverage: 29 of 29 days/i)).toBeTruthy();
  fireEvent.click(pickButton('Apply month'));
  expect(periodTrigger().textContent).toContain('February 2024');
  openPeriod();
  fireEvent.click(pickButton('Undated'));
  fireEvent.click(pickButton('Apply undated'));
  expect(periodTrigger().textContent).toContain('Undated');
  expect(app.store.save).not.toHaveBeenCalled();
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Original', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ period_kind: 'undated', period_start: null, period_end: null }), expect.anything());
});

it.each(['navigation', 'identity loss'] as const)('clears a confirmed first-save draft after editor unmount via %s', async (exit) => {
  const app = setup('#/new');
  const save = vi.mocked(app.store.save);
  let finish!: () => void;
  save.mockImplementationOnce((fields) => new Promise((resolve) => {
    finish = () => resolve({ ...original, ...fields });
  }));
  await screen.findByLabelText('Title');
  change('Title', 'Saved after leaving');
  fireEvent.click(button('Save'));
  expect(localStorage.getItem(draftKey(null))).toContain('Saved after leaving');
  if (exit === 'navigation') await app.go('#/');
  else await app.identity(null);
  await act(async () => finish());
  expect(localStorage.getItem(draftKey(null))).toBeNull();
  if (exit === 'identity loss') expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
  await app.go('#/new');
  if (exit === 'identity loss') await app.identity('owner');
  expect((await screen.findByLabelText<HTMLInputElement>('Title', { exact: true })).value).toBe('');
});

it('keeps in-memory edits and warns before overwriting a different tab’s stored draft', async () => {
  const app = setup('#/edit/first', [original]);
  await screen.findByDisplayValue('Original');
  change('Title', 'First tab');
  const key = draftKey('first');
  const other = JSON.parse(localStorage.getItem(key)!);
  other.fields.title = 'Second tab';
  localStorage.setItem(key, JSON.stringify(other));
  change('Title', 'Keep this in memory');
  expect(value('Title')).toBe('Keep this in memory');
  expect(localStorage.getItem(key)).toContain('Second tab');
  expect(screen.getByRole('alert').textContent).toMatch(/another tab/i);
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Keep this in memory', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledWith(expect.objectContaining({ title: 'Keep this in memory' }), expect.any(Object));
  expect(localStorage.getItem(key)).toContain('Second tab');
});

it('keeps every carried draft through repeated rebases and reload', async () => {
  const app = setup('#/edit/first', [original]);
  await screen.findByDisplayValue('Original');
  change('Title', 'Carry first');
  app.changeRemote({ ...original, title: 'Remote one', version: 'remote-one' });
  fireEvent.click(button('Save'));
  await screen.findByText('Remote one');
  fireEvent.click(button('Start from newer copy'));
  change('Title', 'Carry second');
  app.changeRemote({ ...original, title: 'Remote two', version: 'remote-two' });
  fireEvent.click(button('Save'));
  await screen.findByText('Remote two');
  fireEvent.click(button('Start from newer copy'));
  expect(screen.getByText('Carry first')).toBeTruthy();
  expect(screen.getByText('Carry second')).toBeTruthy();
  app.view.unmount();
  app.mount();
  await screen.findByDisplayValue('Remote two');
  expect(screen.getByText('Carry first')).toBeTruthy();
  expect(screen.getByText('Carry second')).toBeTruthy();
});

it('keeps a draft through Trash, clears it on confirmed purge, and never exposes it on the stale edit route', async () => {
  const app = setup('#/edit/first', [original]);
  await screen.findByDisplayValue('Original');
  change('Title', 'Text that should be purged');
  const key = draftKey('first');
  const raw = localStorage.getItem(key)!;
  localStorage.setItem(draftKey('first', 'other'), raw);
  fireEvent.click(button('Move to Trash'));
  await screen.findByText('Moved to Trash.');
  expect(localStorage.getItem(key)).toBe(raw);
  await app.go('#/trash');
  fireEvent.click(button('Delete permanently'));
  fireEvent.click(button('Confirm permanent deletion'));
  await screen.findByText('Permanently deleted.');
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(draftKey('first', 'other'))).toBe(raw);
  // Simulate a late storage writer from a stale tab, then reload the old edit route.
  localStorage.setItem(key, raw);
  app.view.unmount();
  window.history.replaceState(null, '', '/#/edit/first');
  app.mount();
  await screen.findByText('Episode not found.');
  expect(screen.queryByDisplayValue('Text that should be purged')).toBeNull();
  expect(screen.queryByText(/draft recovered/i)).toBeNull();
});

it('lets the user explicitly discard a recovered draft and reopen the saved copy', async () => {
  const app = setup('#/edit/first', [original]);
  await screen.findByDisplayValue('Original');
  change('Title', 'Discard me');
  app.view.unmount();
  app.mount();
  await screen.findByDisplayValue('Discard me');
  fireEvent.click(button('Discard draft'));
  expect(localStorage.getItem(draftKey('first'))).toContain('Discard me');
  fireEvent.click(button('Confirm discard draft'));
  expect(value('Title')).toBe('Original');
  expect(localStorage.getItem(draftKey('first'))).toBeNull();
});

it('persists the same client UUID when a first save is retried after reopening the draft', async () => {
  const app = setup('#/new');
  await screen.findByLabelText('Title');
  change('Title', 'Retry me');
  const raw = JSON.parse(localStorage.getItem(draftKey(null))!);
  expect(raw.episodeId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  vi.mocked(app.store.save).mockImplementationOnce(async (fields, { id }) => {
    app.changeRemote({ ...original, ...fields, id, version: id, trashed_at: null });
    throw new Error('lost acknowledgement');
  });
  fireEvent.click(button('Save'));
  await screen.findByRole('alert');
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Retry me' }), { id: raw.episodeId, version: null });
  app.view.unmount();
  app.mount();
  await screen.findByDisplayValue('Retry me');
  fireEvent.click(button('Save'));
  await screen.findByText('Saved.');
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Retry me' }), { id: raw.episodeId, version: null });
  expect(localStorage.getItem(draftKey(null))).toBeNull();
  expect((await app.store.load()).episodes).toHaveLength(1);
});

it('preserves a different tab’s draft written while a first save was pending, even after sign-out', async () => {
  const app = setup('#/new');
  let finish!: () => void;
  vi.mocked(app.store.save).mockImplementationOnce((fields, { id }) => new Promise((resolve) => {
    finish = () => resolve({ ...original, ...fields, id, version: id });
  }));
  await screen.findByLabelText('Title');
  change('Title', 'Pending save');
  fireEvent.click(button('Save'));
  const key = draftKey(null);
  const other = JSON.parse(localStorage.getItem(key)!);
  other.fields.title = 'Wrote while saving';
  localStorage.setItem(key, JSON.stringify(other));
  await app.identity(null);
  await act(async () => finish());
  expect(localStorage.getItem(key)).toBe(JSON.stringify(other));
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
});

it('shows an existing newer copy found during a create retry and only updates after deliberate rebase', async () => {
  const app = setup('#/new');
  await screen.findByLabelText('Title');
  change('Title', 'Unacknowledged draft');
  const id = JSON.parse(localStorage.getItem(draftKey(null))!).episodeId;
  const newer = { ...original, title: 'Saved on another device', id, version: 'resaved' };
  vi.mocked(app.store.save).mockImplementationOnce(async () => {
    app.changeRemote(newer);
    throw new EpisodeCreateConflict(newer);
  });
  fireEvent.click(button('Save'));
  await screen.findByText(newer.title);
  expect(value('Title')).toBe('Unacknowledged draft');
  expect((button('Save') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button('Start from newer copy'));
  expect(value('Title')).toBe(newer.title);
  expect(screen.getByText('Unacknowledged draft')).toBeTruthy();
  change('Title', 'Deliberate edit');
  fireEvent.click(button('Save'));
  await screen.findByText('Saved.');
  fireEvent.click(button('Unassigned'));
  await screen.findByRole('heading', { name: 'Deliberate edit', level: 2 });
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Deliberate edit' }), newer);
});

it('does not put a purged episode back in the active list when an older save acknowledgement finally arrives', async () => {
  const app = setup('#/new');
  let finish!: () => void;
  vi.mocked(app.store.save).mockImplementationOnce((fields, { id }) => new Promise((resolve) => {
    finish = () => resolve({ ...original, ...fields, id, version: id });
  }));
  await screen.findByLabelText('Title');
  change('Title', 'Purged before acknowledgement');
  const id = JSON.parse(localStorage.getItem(draftKey(null))!).episodeId;
  fireEvent.click(button('Save'));
  await app.go('#/');
  // Another tab permanently deletes the already committed row.
  localStorage.setItem(`canon:purged:${JSON.stringify([JSON.stringify(['', 'owner']), id])}`, '1');
  await act(async () => finish());
  expect(screen.queryByText('Purged before acknowledgement')).toBeNull();
});

const title = (name: string) => screen.findByRole('heading', { name, level: 1 });
const archiveSeasons = [{ id: 's', name: 'Small Hours', created_at: '2026-01-01T00:00:00Z' }, { id: 't', name: 'Making Maps', created_at: '2026-02-01T00:00:00Z' }];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const archiveRow: Episode = { ...original, id: uuid(1), season_id: 's', title: 'Map in the rain', rating: 7,
  synopsis: 'A paper map.', storyline: 'First paragraph.\n\nSecond paragraph.' };
const date = (period_start: string) => ({ period_kind: 'day' as const, period_start, period_end: period_start });

it('keeps the existing landing season while browsing, backfilling, and moving a rated episode', async () => {
  const app = setup('#/', [archiveRow], archiveSeasons, 't');
  await title('Making Maps');
  fireEvent.click(button('Small Hours'));
  await title('Small Hours');
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'Manage seasons' }));
  await title('Manage seasons');
  expect(screen.queryByRole('button', { name: /current season/i })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Back to archive' }));
  await title('Small Hours');
  const link = `#/episode/${archiveRow.id}`;
  fireEvent.click(screen.getByRole('link', { name: archiveRow.title }));
  await title(archiveRow.title);
  const editLink = screen.getByRole('link', { name: 'Edit episode' });
  expect(editLink.getAttribute('href')).toBe(`#/edit/${archiveRow.id}`);
  expect(window.location.hash).toBe(link);
  fireEvent.click(editLink);
  await screen.findByLabelText('Rating');
  expect(value('Rating')).toBe('7');
  change('Rating', '9');
  change('Season', 't');
  pickDay('2025-12-02');
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Map in the rain', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  await app.go('#/');
  await title('Small Hours');
  fireEvent.click(button('Making Maps'));
  expect(screen.getByRole('link', { name: archiveRow.title }).getAttribute('href')).toBe(link);
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  app.view.unmount();
  localStorage.clear();
  app.mount();
  await title('Making Maps');
  await app.go(link);
  await title(archiveRow.title);
  expect(screen.getByText('A paper map.')).toBeTruthy();
  expect(screen.getByText(/First paragraph/).textContent).toBe(archiveRow.storyline);
  expect(screen.getByText('December 2, 2025')).toBeTruthy();
  expect(screen.getByText('9/10')).toBeTruthy();
  expect(screen.getByText('Making Maps')).toBeTruthy();
  await app.identity(null);
  expect(screen.queryByText('A paper map.')).toBeNull();
});

it('orders dates and creation ties ahead of Undated in the no-season chart and index; chart inputs only switch preview', async () => {
  const start = { ...archiveRow, ...date('2026-01-01'), id: uuid(2), title: 'Early', season_id: null };
  const tie = { ...start, id: uuid(3), title: 'Later tie', created_at: '2026-01-02T00:00:00Z' };
  const dash = { ...start, id: uuid(4), title: 'Unrated', rating: null, ...date('2026-01-02') };
  const last = { ...original, id: uuid(5), title: 'Undated entry' };
  const long = Array.from({ length: 30 }, (_, index) => ({ ...tie, ...date('2026-02-01'), id: uuid(index + 100), title: `Fictional ${index}` }));
  setup('#/', [last, ...long, dash, tie, start], []);
  await title('Unassigned');
  const chart = screen.getByRole('group', { name: 'Episode ratings chart' });
  const slots = within(chart).getAllByRole('button');
  expect(slots).toHaveLength(34);
  expect(slots.slice(0, 3).map((slot) => slot.getAttribute('aria-label'))).toEqual([
    'Episode 1: Early, 7/10', 'Episode 2: Later tie, 7/10', 'Episode 3: Unrated, Not rated',
  ]);
  expect(slots[2].textContent).toContain('—');
  expect(slots[2].querySelector('.rating-bar')).toBeNull();
  expect(slots[0].querySelector('.rating-bar')).not.toBeNull();
  const preview = screen.getByRole('region', { name: 'Episode preview' });
  expect(chart.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const dated = screen.getByRole('list', { name: 'Dated episodes' });
  expect(preview.compareDocumentPosition(dated) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(dated).getAllByRole('link').slice(0, 3).map((link) => link.getAttribute('href'))).toEqual([start, tie, dash].map(({ id }) => `#/episode/${id}`));
  expect(within(screen.getByRole('list', { name: 'Undated episodes' })).getByRole('link').textContent).toContain(last.title);
  fireEvent.click(slots[1]);
  expect(within(preview).getByText(tie.title)).toBeTruthy();
  // A touch tap activates the native button's click; the chart doesn't handle swipe as selection.
  fireEvent.touchStart(slots[2]);
  fireEvent.touchEnd(slots[2]);
  fireEvent.click(slots[2]);
  expect(within(preview).getByText(/Not rated/)).toBeTruthy();
  fireEvent.keyDown(slots[2], { key: 'End' });
  expect(document.activeElement).toBe(slots.at(-1));
  expect(within(preview).getByText(last.title)).toBeTruthy();
  expect(window.location.hash).toBe('#/');
  fireEvent.click(within(preview).getByRole('link'));
  await title(last.title);
  expect(window.location.hash).toBe(`#/episode/${last.id}`);
});

it('ranks saved ratings across seasons from top navigation, excluding unrated and Trash, and allows clearing a rating', async () => {
  const other = { ...archiveRow, id: uuid(2), title: 'Elsewhere', season_id: 't', rating: 8 };
  const unassigned = { ...other, id: uuid(3), title: 'Unassigned winner', season_id: null, rating: 9 };
  const gone = { ...other, id: uuid(4), title: 'Gone', rating: 10, trashed_at: '2026-02-01' };
  const unrated = { ...other, id: uuid(5), title: 'No rating', rating: null };
  const app = setup('#/', [archiveRow, other, unassigned, gone, unrated], archiveSeasons, 's');
  await title('Small Hours');
  const top = screen.getByRole('link', { name: 'Top-rated' });
  expect(top.closest('nav')).toBeTruthy();
  fireEvent.click(top);
  await title('Top-rated');
  const ranked = () => within(screen.getByRole('list', { name: 'Ranked episodes' })).getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(ranked()).toEqual([unassigned, other, archiveRow].map(({ id }) => `#/episode/${id}`));
  expect(screen.queryByText('Across the journal')).toBeNull();
  const cards = within(screen.getByRole('list', { name: 'Ranked episodes' })).getAllByRole('link');
  expect(cards.map((link) => link.className)).toEqual(Array(3).fill('archive-preview-link'));
  expect(cards[0].textContent).toContain('Rank 01');
  expect(cards[0].textContent).toContain('Unassigned');
  expect(cards[0].textContent).toContain('9/10');
  const second = within(screen.getByRole('list', { name: 'Ranked episodes' })).getByRole('link', {
    name: 'Elsewhere', description: /Rank 02.*Making Maps.*8\/10/,
  });
  expect(within(second).getByRole('heading', { name: 'Elsewhere', level: 2 })).toBeTruthy();
  fireEvent.click(second);
  await title('Elsewhere');
  fireEvent.click(screen.getByRole('link', { name: 'Edit episode' }));
  await screen.findByLabelText('Rating');
  change('Rating', '');
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Elsewhere', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  await app.go('#/top-rated');
  expect(ranked()).toEqual([unassigned, archiveRow].map(({ id }) => `#/episode/${id}`));
  await app.go(`#/episode/${gone.id}`);
  expect(await screen.findByText('Episode not found.')).toBeTruthy();
  await app.go('#/');
  expect(screen.getByRole('link', { name: 'Trash' })).toBeTruthy();
});

it('manages named seasons without automatically choosing one, and will not delete a season containing even a trashed episode', async () => {
  const app = setup('#/', [{ ...archiveRow, trashed_at: '2026-01-01' }], archiveSeasons, 's');
  await title('Small Hours');
  fireEvent.click(screen.getByRole('link', { name: 'Manage seasons' }));
  await title('Manage seasons');
  expect(screen.getByText('Move or permanently remove its episodes (including Trash) before deleting this season.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Delete empty season' })).toBeNull();
  change('New season name', 'New chapter');
  fireEvent.click(button('Create season'));
  await screen.findByText('Season created.');
  change('Season to manage', 'added');
  expect(value('Season name')).toBe('New chapter');
  change('Season name', 'New title');
  fireEvent.click(button('Rename season'));
  await screen.findByDisplayValue('New title');
  fireEvent.click(button('Delete empty season'));
  expect(app.store.deleteSeason).not.toHaveBeenCalled();
  fireEvent.click(button('Confirm season deletion'));
  await screen.findByText('Season deleted.');
  expect(value('Season to manage')).toBe('');
  fireEvent.click(screen.getByRole('link', { name: 'Back to archive' }));
  await title('Small Hours');
  expect(app.store.deleteSeason).toHaveBeenCalledExactlyOnceWith('added');
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('recovers a pre-rating draft without clearing the saved rating', async () => {
  localStorage.setItem(draftKey('first'), JSON.stringify({ version: original.version, fields: {
    kind: 'undated', title: 'Earlier draft', synopsis: '', storyline: '', season: '', date: '', end: '',
  } }));
  const app = setup('#/edit/first', [{ ...original, rating: 6 }]);
  await screen.findByDisplayValue('Earlier draft');
  expect(value('Rating')).toBe('6');
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Earlier draft', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledWith(expect.objectContaining({ rating: 6 }), expect.any(Object));
});

it('recovers a draft after its selected season is deleted and saves in the displayed Unassigned scope', async () => {
  const saved = { ...original, season_id: 't' };
  const overlap = { ...original, id: uuid(1), title: 'Unassigned overlap', ...date('2026-05-01') };
  const other = { ...overlap, id: uuid(2), title: 'Assigned overlap', season_id: 't' };
  const route = '#/edit/first';
  const app = setup(route, [saved, overlap, other], archiveSeasons, 't');
  await screen.findByDisplayValue('Original');
  change('Title', 'Draft title');
  change('Storyline', 'First paragraph.\n\nSecond paragraph.');
  change('Season', 's');
  pickDay('2026-05-01');
  const snapshot = localStorage.getItem(draftKey('first'));
  await app.go('#/');
  fireEvent.click(button('Small Hours'));
  fireEvent.click(screen.getByRole('link', { name: 'Manage seasons' }));
  await title('Manage seasons');
  fireEvent.click(button('Delete empty season'));
  fireEvent.click(button('Confirm season deletion'));
  await screen.findByText('Season deleted.');
  await app.go(route);
  await screen.findByDisplayValue('Draft title');
  expect(value('Season')).toBe('');
  expect(screen.getByText(/season is no longer available.*unassigned/i)).toBeTruthy();
  expect(screen.getByText('Unassigned overlap')).toBeTruthy();
  expect(screen.queryByText('Assigned overlap')).toBeNull();
  expect(localStorage.getItem(draftKey('first'))).toBe(snapshot);
  expect(app.store.save).not.toHaveBeenCalled();
  expect((await app.store.load()).episodes.find(({ id }) => id === saved.id)).toEqual(saved);
  fireEvent.click(button('Save anyway'));
  await screen.findByRole('heading', { name: 'Draft title', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    title: 'Draft title', storyline: 'First paragraph.\n\nSecond paragraph.', season_id: null,
  }), expect.objectContaining({ id: saved.id, version: saved.version }));
});

it('refreshes after a selected season is deleted while the editor is open, without retrying the write', async () => {
  const app = setup('#/edit/first', [original], archiveSeasons);
  await screen.findByDisplayValue('Original');
  change('Title', 'Draft after remote deletion');
  change('Season', 's');
  const snapshot = localStorage.getItem(draftKey('first'));
  await app.store.deleteSeason('s');
  fireEvent.click(button('Save'));
  await screen.findByText(/season is no longer available.*unassigned/i);
  expect(value('Season')).toBe('');
  expect(value('Title')).toBe('Draft after remote deletion');
  expect(localStorage.getItem(draftKey('first'))).toBe(snapshot);
  expect(app.store.save).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Save'));
  await screen.findByRole('heading', { name: 'Draft after remote deletion', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ season_id: null }), expect.objectContaining({ version: original.version }));
});

it('replaces Edit with Save in the shared toolbar and backs out to the episode without saving the draft', async () => {
  const app = setup('#/episode/first', [original]);
  await title('Original');
  const edit = screen.getByRole('link', { name: 'Edit episode' });
  const toolbar = edit.closest('.episode-toolbar');
  expect(toolbar?.contains(screen.getByRole('link', { name: 'Back to archive' }))).toBe(true);
  fireEvent.click(edit);
  await screen.findByDisplayValue('Original');
  const back = screen.getByRole('link', { name: 'Back to episode' });
  const save = button('Save');
  expect(save.closest('.episode-toolbar')).toBe(back.closest('.episode-toolbar'));
  expect(save.closest('.episode-toolbar')).not.toBeNull();
  expect(back.getAttribute('href')).toBe('#/episode/first');
  change('Title', 'Unsaved edit');
  fireEvent.click(back);
  await title('Original');
  expect(app.store.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'Edit episode' }));
  await screen.findByDisplayValue('Unsaved edit');
  expect(screen.getByText('Draft recovered from this browser.')).toBeTruthy();
});

it('returns from episode detail to the browsed archive without changing the current season', async () => {
  const app = setup('#/', [archiveRow], archiveSeasons, 't');
  await title('Making Maps');
  fireEvent.click(button('Small Hours'));
  fireEvent.click(screen.getByRole('link', { name: archiveRow.title }));
  await title(archiveRow.title);
  const back = screen.getByRole('link', { name: 'Back to archive' });
  expect(back.getAttribute('href')).toBe('#/');
  fireEvent.click(back);
  await title('Small Hours');
  expect(screen.getByRole('button', { name: 'Small Hours', pressed: true })).toBeTruthy();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('browses named seasons in a button strip without exposing settings controls on Home', async () => {
  const app = setup('#/', [archiveRow, original], archiveSeasons, 's');
  await title('Small Hours');
  const strip = screen.getByRole('group', { name: 'Browse season' });
  expect(within(strip).getAllByRole('button').map((item) => item.textContent)).toEqual(['S1', 'S2', 'Unassigned']);
  expect(within(strip).getByRole('button', { name: 'Small Hours', pressed: true })).toBeTruthy();
  expect(strip.compareDocumentPosition(screen.getByRole('group', { name: 'Episode ratings chart' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(within(strip).getByRole('button', { name: 'Unassigned' }));
  await title('Unassigned');
  expect(within(strip).getByRole('button', { name: 'Unassigned', pressed: true })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Clear current season' })).toBeNull();
  expect(screen.queryByLabelText('New season name')).toBeNull();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  const manage = screen.getByRole('link', { name: 'Manage seasons' });
  expect(manage.getAttribute('href')).toBe('#/seasons');
  fireEvent.click(manage);
  await title('Manage seasons');
  expect(screen.queryByText(/current season/i)).toBeNull();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('can delete an empty previously pinned season directly below its rename form', async () => {
  const app = setup('#/seasons', [], archiveSeasons, 't');
  await title('Manage seasons');
  change('Season to manage', 't');
  const rename = button('Rename season');
  const remove = button('Delete empty season');
  expect(rename.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(remove);
  fireEvent.click(button('Confirm season deletion'));
  await screen.findByText('Season deleted.');
  expect(app.store.deleteSeason).toHaveBeenCalledExactlyOnceWith('t');
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('omits the visible chart legend while retaining spoken scores and selectable unrated slots', async () => {
  setup('#/', [archiveRow, { ...archiveRow, id: uuid(2), title: 'Unrated example', rating: null }], archiveSeasons, 's');
  await title('Small Hours');
  expect(screen.queryByText(/out of 10.*not rated/i)).toBeNull();
  const chart = screen.getByRole('group', { name: 'Episode ratings chart' });
  expect(within(chart).getByRole('button', { name: /7\/10/, pressed: true })).toBeTruthy();
  const dash = within(chart).getByRole('button', { name: /Unrated example, Not rated/ });
  fireEvent.click(dash);
  expect(dash.getAttribute('aria-pressed')).toBe('true');
  expect(dash.querySelector('.rating-dash')?.textContent).toBe('—');
});

it('numbers flat season tabs by creation instant then ID, retaining their real names', async () => {
  const created_at = '2026-01-01T10:00:00.000002+01:00';
  const app = setup('#/', [], [
    { id: 'b', name: 'Second', created_at },
    { id: 'a', name: 'First', created_at },
    { id: '0', name: 'Third', created_at: '2026-01-01T09:00:00.000003Z' },
  ], 'b');
  await title('Second');
  const group = within(screen.getByRole('group', { name: 'Browse season' }));
  expect(group.getAllByRole('button').map((tab) => tab.textContent)).toEqual(['S1', 'S2', 'S3']);
  expect(group.getByRole('button', { name: 'Second', pressed: true }).title).toBe('Second');
  fireEvent.click(group.getByRole('button', { name: 'First' }));
  await title('First');
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('links Trash beside Manage seasons in the empty archive, not the top nav', async () => {
  setup('#/', [], []);
  await title('Episodes');
  expect(within(screen.getByRole('navigation', { name: 'Journal' })).queryByRole('link', { name: 'Trash' })).toBeNull();
  const link = screen.getByRole('link', { name: 'Trash' });
  expect(link.closest('footer')).toBe(screen.getByRole('link', { name: 'Manage seasons' }).closest('footer'));
  fireEvent.click(link);
  await title('Trash');
  expect(window.location.hash).toBe('#/trash');
  fireEvent.click(screen.getByRole('link', { name: 'Back to archive' }));
  await title('Episodes');
});

it.each([['Browse season', 'seasons'], ['Episode ratings chart', 'episode ratings']])(
  'scrolls %s from outside the strip without selecting or navigating, updating at either edge', async (groupName, label) => {
    const app = setup('#/', [archiveRow], archiveSeasons, 's');
    await title('Small Hours');
    const viewport = screen.getByRole('group', { name: groupName });
    const frame = viewport.parentElement!;
    const selected = within(viewport).getByRole('button', { pressed: true });
    let width = 480;
    let naturalContentWidth = 450;
    const gutterWidth = label === 'seasons' ? 44 : 88;
    const resize = () => fireEvent(window, new Event('resize'));
    const right = `Scroll ${label} right`;
    const left = `Scroll ${label} left`;
    Object.defineProperty(frame, 'clientWidth', { get: () => width });
    Object.defineProperties(viewport, {
      clientWidth: { get: () => width < naturalContentWidth ? width - gutterWidth : width },
      scrollWidth: { get: () => Math.max(naturalContentWidth, viewport.clientWidth) },
    });
    const scrollBy = vi.fn(({ left: delta }: ScrollToOptions) => {
      viewport.scrollLeft = Math.min(viewport.scrollWidth - viewport.clientWidth, Math.max(0, viewport.scrollLeft + (delta ?? 0)));
      fireEvent.scroll(viewport);
    });
    Object.defineProperty(viewport, 'scrollBy', { value: scrollBy });
    resize();
    expect(screen.queryByRole('button', { name: right })).toBeNull();
    expect(screen.queryByRole('button', { name: left })).toBeNull();
    width = 420;
    resize();
    expect(screen.queryByRole('button', { name: left })).toBeNull();
    expect(viewport.contains(button(right))).toBe(false);
    fireEvent.click(button(right));
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }));
    expect(viewport.scrollLeft).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: right })).toBeNull();
    fireEvent.click(button(left));
    expect(viewport.scrollLeft).toBe(0);
    viewport.scrollLeft = 20;
    fireEvent.scroll(viewport);
    expect(button(left)).toBeTruthy();
    expect(button(right)).toBeTruthy();
    width = 480;
    resize();
    expect(screen.queryByRole('button', { name: left })).toBeNull();
    expect(screen.queryByRole('button', { name: right })).toBeNull();
    naturalContentWidth = 700;
    resize();
    expect(button(right)).toBeTruthy();
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(window.location.hash).toBe('#/');
    expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  },
);

it('recovers invalid and decimal rating drafts, then saves and displays the exact rating', async () => {
  const other = { ...archiveRow, id: uuid(2), title: 'Other score', rating: 7.4 };
  const route = `#/edit/${archiveRow.id}`;
  const app = setup(route, [archiveRow, other], archiveSeasons, 's');
  await screen.findByLabelText('Rating');
  change('Rating', '7.55');
  await app.go('#/');
  await app.go(route);
  await screen.findByDisplayValue('7.55');
  fireEvent.click(button('Save'));
  expect(screen.getByRole('alert').textContent).toMatch(/one decimal place/);
  expect(app.store.save).not.toHaveBeenCalled();
  change('Rating', '7.5');
  await app.go('#/');
  await app.go(route);
  await screen.findByDisplayValue('7.5');
  fireEvent.click(button('Save'));
  await title(archiveRow.title);
  expect(screen.getByText('7.5/10')).toBeTruthy();
  expect(app.store.save).toHaveBeenCalledWith(expect.objectContaining({ rating: 7.5 }), expect.objectContaining({ version: archiveRow.version }));
  await app.go('#/');
  expect(screen.getByRole('button', { name: /7\.5\/10/ }).querySelector<HTMLElement>('.rating-bar')?.style.height).toBe('75%');
  await app.go('#/top-rated');
  const ranked = within(screen.getByRole('list', { name: 'Ranked episodes' })).getAllByRole('link');
  expect(ranked.map((link) => link.getAttribute('href'))).toEqual([archiveRow, other].map(({ id }) => `#/episode/${id}`));
});

it('keeps an accessible archive heading without showing the old summary or rating axis', async () => {
  setup('#/', [archiveRow], archiveSeasons, 's');
  expect((await title('Small Hours')).classList.contains('archive-sr')).toBe(true);
  expect(screen.queryByText('Current season')).toBeNull();
  expect(screen.queryByText('1 episode')).toBeNull();
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByText('Season').parentElement?.contains(screen.getByRole('group', { name: 'Browse season' }))).toBe(true);
});

it('pages the chart to a measured slot including its inset and gap, even at the last edge', async () => {
  setup('#/', Array.from({ length: 11 }, (_, i) => ({ ...archiveRow, id: uuid(i + 10) })), archiveSeasons, 's');
  await title('Small Hours');
  const viewport = screen.getByRole('group', { name: 'Episode ratings chart' });
  const frame = viewport.parentElement!;
  const track = viewport.firstElementChild!;
  const slots = within(viewport).getAllByRole('button');
  Object.defineProperty(frame, 'clientWidth', { value: 338 });
  Object.defineProperties(viewport, {
    clientWidth: { value: 250 },
    scrollWidth: { get: () => 593 + (parseFloat(viewport.style.getPropertyValue('--strip-tail')) || 0) },
  });
  const rect = (x: number, width: number) => new DOMRect(x, 0, width, 80);
  viewport.getBoundingClientRect = () => rect(62, 250);
  track.getBoundingClientRect = () => rect(62 - viewport.scrollLeft, 593);
  slots.forEach((slot, index) => { slot.getBoundingClientRect = () => rect(64 + 54 * index - viewport.scrollLeft, 49); });
  const scrollBy = vi.fn(({ left = 0 }: ScrollToOptions) => {
    viewport.scrollLeft = Math.max(0, Math.min(viewport.scrollWidth - viewport.clientWidth, viewport.scrollLeft + left));
    fireEvent.scroll(viewport);
  });
  Object.defineProperty(viewport, 'scrollBy', { value: scrollBy });
  fireEvent(window, new Event('resize'));
  fireEvent.click(button('Scroll episode ratings right'));
  expect(viewport.scrollLeft).toBe(216);
  fireEvent.click(button('Scroll episode ratings right'));
  expect(viewport.scrollLeft).toBe(378);
  expect(screen.queryByRole('button', { name: 'Scroll episode ratings right' })).toBeNull();
  fireEvent.click(button('Scroll episode ratings left'));
  expect(viewport.scrollLeft).toBe(162);
  expect(slots[0].getAttribute('aria-pressed')).toBe('true');
  expect(window.location.hash).toBe('#/');
});

it('shows the displayed season ordinal and rounds only the average of saved live rated episodes', async () => {
  const rated = (id: number, rating: number | null, season_id: string | null) =>
    ({ ...archiveRow, id: uuid(id), title: `Episode ${id}`, rating, season_id });
  const app = setup('#/', [rated(1, 7.4, 's'), rated(2, 7.5, 's'), rated(3, null, 's'),
    { ...rated(4, 10, 's'), trashed_at: '2026-01-01' }, rated(5, 2, 't'), rated(6, 9, null)], archiveSeasons, 's');
  await title('Small Hours');
  const chart = screen.getByRole('region', { name: 'S1 Episodes' });
  expect(within(chart).queryByRole('heading', { name: 'Episode ratings' })).toBeNull();
  expect(within(chart).getByText(/7\.5\s+Average/)).toBeTruthy();
  expect(within(chart).getByText('★').getAttribute('aria-hidden')).toBe('true');
  const slots = within(chart).getByRole('group', { name: 'Episode ratings chart' });
  expect(within(slots).getByRole('button', { name: /7\.4\/10/ })).toBeTruthy();
  expect(within(slots).getByRole('button', { name: /7\.5\/10/ })).toBeTruthy();
  expect(within(slots).getAllByRole('button')).toHaveLength(3);
  fireEvent.click(button('Making Maps'));
  expect(within(screen.getByRole('region', { name: 'S2 Episodes' })).getByText(/2\.0\s+Average/)).toBeTruthy();
  fireEvent.click(button('Unassigned'));
  expect(within(screen.getByRole('region', { name: 'Unassigned Episodes' })).getByText(/9\.0\s+Average/)).toBeTruthy();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
});

it('shows no invented score for all-unrated or empty seasons', async () => {
  setup('#/', [{ ...archiveRow, rating: null }], archiveSeasons, 's');
  await title('Small Hours');
  expect(screen.getByRole('heading', { name: 'S1 Episodes' })).toBeTruthy();
  expect(screen.getByText('No ratings yet')).toBeTruthy();
  expect(screen.queryByText(/\d+\.\d+\s+Average/)).toBeNull();
  expect(screen.getByRole('button', { name: /Not rated/ })).toBeTruthy();
  fireEvent.click(button('Making Maps'));
  expect(screen.getByRole('heading', { name: 'S2 Episodes' })).toBeTruthy();
  expect(screen.getByText('No episodes yet.')).toBeTruthy();
  expect(screen.queryByText(/\d+\.\d+\s+Average/)).toBeNull();
  expect(screen.queryByRole('group', { name: 'Episode ratings chart' })).toBeNull();
});


it('keeps saved text and successful photos after a partial upload, then retries just the failed file', async () => {
  const bitmap = vi.fn(async () => ({ width: 6, height: 4, close() {} }));
  vi.stubGlobal('createImageBitmap', bitmap);
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['webp'], { type: 'image/webp' })));
  let gallery: Photo[] = [];
  let seq = 0;
  let failPath = '';
  const objects = new Set<string>();
  const photoStore: PhotoStore = {
    download: vi.fn(async () => { throw new Error('no preview in this fixture'); }),
    remove: vi.fn(),
    upload: vi.fn(async (path) => {
      if (gallery.length === 2 && path.endsWith('thumbnail.webp') && !failPath) { failPath = path; throw new Error('offline'); }
      objects.add(path);
    }),
    change: vi.fn(async (row, op) => {
      if (op.operation === 'reserve') gallery = [...gallery, { id: op.photo, position: gallery.length + 1, state: 'pending', is_cover: false,
        display_path: `${op.photo}/display.webp`, thumbnail_path: `${op.photo}/thumbnail.webp` }];
      if (op.operation === 'publish') {
        const p = gallery.find(({ id }) => id === op.photo)!;
        if (!objects.has(p.display_path) || !objects.has(p.thumbnail_path)) throw new Error('missing variant');
        gallery = gallery.map((entry) => entry === p ? { ...entry, state: 'ready' } : entry);
      }
      return { photos: gallery, version: `${row.id}-${++seq}`, photo_purge_started: false };
    }),
  };
  try {
    const app = setup('#/new', [], [], null, photoStore);
    await screen.findByLabelText('Title');
    change('Title', 'Persistent text');
    fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: [new File(['one'], 'one.jpg'), new File(['two'], 'two.jpg')] } });
    fireEvent.click(button('Save'));
    await screen.findByText('two.jpg — Upload failed');
    expect(screen.getByText('Photo 1 · Cover')).toBeTruthy();
    expect(screen.queryByText(/one.jpg/)).toBeNull();
    expect(value('Title')).toBe('Persistent text');
    expect(app.store.save).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(0);
    fireEvent.click(button('Retry upload 1: two.jpg'));
    await screen.findByText('Photo uploaded.');
    expect(screen.getByText('Photo 2')).toBeTruthy();
    expect(photoStore.upload).toHaveBeenCalledTimes(5);
    expect(photoStore.upload).toHaveBeenLastCalledWith(failPath, expect.any(Blob));
    expect(app.store.save).toHaveBeenCalledOnce();
  } finally { context.mockRestore(); encode.mockRestore(); vi.unstubAllGlobals(); }
});

it.each(['hash navigation', 'pagehide', 'session loss'] as const)('does not report a full save or start uploads after %s interrupts the text save', async (exit) => {
  const photoStore: PhotoStore = { download: vi.fn(), upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  const app = setup('#/new', [], [], null, photoStore);
  let finish!: () => void;
  vi.mocked(app.store.save).mockImplementationOnce((fields) => new Promise((resolve) => {
    finish = () => resolve({ ...original, ...fields });
  }));
  await screen.findByLabelText('Title');
  change('Title', 'Save with photos');
  fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: [new File(['one'], 'one.jpg')] } });
  fireEvent.click(button('Save'));
  if (exit === 'hash navigation') {
    await app.go('#/');
  } else if (exit === 'pagehide') {
    const beforeUnload = new Event('beforeunload', { cancelable: true });
    fireEvent(window, beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(true);
    fireEvent(window, new Event('pagehide'));
    fireEvent(window, new Event('pageshow'));
  } else {
    await app.identity(null);
  }
  await act(async () => finish());
  expect(localStorage.getItem(draftKey(null))).toBeNull();
  expect(photoStore.change).not.toHaveBeenCalled();
  expect(photoStore.upload).not.toHaveBeenCalled();
  expect(screen.queryByText('Saved.')).toBeNull();
  if (exit === 'session loss') {
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText(/Text saved/)).toBeNull();
  } else {
    expect(screen.getByText('Text saved. Photo uploads were interrupted.')).toBeTruthy();
    expect(screen.queryByText(/one.jpg/)).toBeNull();
  }
});

it('prevents an accidental journal link click while saving a selected photo batch but leaves sign-out enabled', async () => {
  const photoStore: PhotoStore = { download: vi.fn(), upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  const app = setup('#/new', [], [], null, photoStore);
  let finish!: () => void;
  vi.mocked(app.store.save).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(null); }));
  await screen.findByLabelText('Title');
  change('Title', 'Saving');
  fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: [new File(['one'], 'one.jpg')] } });
  fireEvent.click(button('Save'));
  expect(fireEvent.click(screen.getByRole('link', { name: 'Top-rated' }))).toBe(false);
  expect(screen.getByText('Wait for the photo save to finish before navigating.')).toBeTruthy();
  expect((button('Sign out') as HTMLButtonElement).disabled).toBe(false);
  await act(async () => finish());
});

it('reports saved text and stops further photo operations when the hash changes during an upload', async () => {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 6, height: 4, close() {} })));
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['webp'], { type: 'image/webp' })));
  let resolveUpload!: () => void;
  let startedUpload!: () => void;
  const started = new Promise<void>((resolve) => { startedUpload = resolve; });
  const photoStore: PhotoStore = {
    download: vi.fn(), remove: vi.fn(),
    upload: vi.fn(() => new Promise<void>((resolve) => { resolveUpload = resolve; startedUpload(); })),
    change: vi.fn<PhotoStore['change']>(async (_row, op) => {
      if (op.operation !== 'reserve') throw new Error('unexpected operation');
      return { version: 'reserved', photo_purge_started: false, photos: [
        { id: op.photo, state: 'pending', position: 1, is_cover: false, display_path: 'display.webp', thumbnail_path: 'thumbnail.webp' },
      ] };
    }),
  };
  try {
    const app = setup('#/new', [], [], null, photoStore);
    await screen.findByLabelText('Title');
    change('Title', 'Saved before the upload');
    fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: [new File(['one'], 'one.jpg')] } });
    await act(async () => { fireEvent.click(button('Save')); await started; });
    await app.go('#/');
    await act(async () => resolveUpload());
    expect(photoStore.upload).toHaveBeenCalledOnce();
    expect(photoStore.change).toHaveBeenCalledOnce();
    expect(screen.getByText('Text saved. Photo uploads were interrupted.')).toBeTruthy();
    expect(screen.queryByText('Saved.')).toBeNull();
    expect(localStorage.length).toBe(0);
  } finally { context.mockRestore(); encode.mockRestore(); vi.unstubAllGlobals(); }
});

it('keeps the full-width photo manager inside the editor fieldset and Save associated with the form', async () => {
  const photos: PhotoStore = { download: vi.fn(), upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  const app = setup('#/edit/first', [original], [], null, photos);
  const title = await screen.findByLabelText('Title');
  const options = periodTrigger().closest('.episode-options');
  const manager = screen.getByRole('region', { name: 'Photos' });
  expect(options?.nextElementSibling).toBe(manager);
  expect(manager.parentElement).toBe(title.closest('fieldset'));
  const save = button('Save') as HTMLButtonElement;
  expect(save.form).toBe(title.closest('form'));
  expect(within(manager).getByLabelText('Add photos')).toBeTruthy();
  change('Title', 'Revised title');
  fireEvent.click(save);
  await screen.findByRole('heading', { name: 'Revised title', level: 1 });
  expect(screen.queryByText('Saved.')).toBeNull();
  expect(app.store.save).toHaveBeenCalledOnce();
});

it('announces validation and failed-save feedback beside Save, not below the photos', async () => {
  const photos: PhotoStore = { download: vi.fn(), upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  const app = setup('#/edit/first', [original], [], null, photos);
  await screen.findByLabelText('Title');
  const save = button('Save');
  const feedback = save.parentElement?.nextElementSibling;
  const manager = screen.getByRole('region', { name: 'Photos' });
  expect(screen.queryByText(/for example, 7.5/)).toBeNull();
  for (const invalid of ['0', '11', '7.55', 'abc']) {
    change('Rating', invalid);
    expect(screen.getByLabelText('Rating').getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(save);
    expect(screen.getByLabelText('Rating').getAttribute('aria-describedby')).toBe(feedback?.id);
    expect(app.store.save).not.toHaveBeenCalled();
  }
  expect(screen.getByRole('alert').parentElement).toBe(feedback);
  expect(feedback?.textContent).toContain('Use 1–10, with at most one decimal place.');
  expect(save.getAttribute('aria-describedby')).toBe(feedback?.id);
  expect((feedback?.compareDocumentPosition(manager) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(app.store.save).not.toHaveBeenCalled();
  change('Rating', '9');
  expect(feedback?.textContent).toBe('');
  vi.mocked(app.store.save).mockRejectedValueOnce(new Error('Fixture save failure'));
  fireEvent.click(save);
  expect((await screen.findByRole('alert')).textContent).toBe('Could not complete the action. Your edits are still here.');
  expect(screen.getByRole('alert').parentElement).toBe(feedback);
  expect(value('Rating')).toBe('9');
});

it('keeps icon-only reorder actions named and removal confirmation keyboard-safe', async () => {
  const entries: Photo[] = ['one', 'two'].map((id, position) => ({ id, position, state: 'ready', is_cover: position === 0,
    display_path: `${id}/display.webp`, thumbnail_path: `${id}/thumbnail.webp` }));
  const photos: PhotoStore = { download: vi.fn(async () => { throw new Error('no preview in this fixture'); }),
    upload: vi.fn(), remove: vi.fn(), change: vi.fn() };
  setup('#/edit/first', [{ ...original, photos: entries }], [], null, photos);
  const first = await screen.findByRole('group', { name: 'Actions for photo 1' });
  const second = screen.getByRole('group', { name: 'Actions for photo 2' });
  const earlier = within(first).getByRole('button', { name: 'Move photo 1 earlier' }) as HTMLButtonElement;
  const later = within(second).getByRole('button', { name: 'Move photo 2 later' }) as HTMLButtonElement;
  for (const arrow of [earlier, later]) {
    expect(arrow.disabled).toBe(true);
    expect(arrow.textContent).toBe('');
    expect(arrow.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  }
  expect(within(second).getByRole('button', { name: 'Set as cover: photo 2' })).toBeTruthy();
  const remove = within(second).getByRole('button', { name: 'Remove photo 2' });
  fireEvent.click(remove);
  const confirm = within(second).getByRole('group', { name: 'Confirm: Remove photo 2' });
  const keep = within(confirm).getByRole('button', { name: 'Keep photo' });
  expect(document.activeElement).toBe(keep);
  fireEvent.click(keep);
  expect(document.activeElement).toBe(within(second).getByRole('button', { name: 'Remove photo 2' }));
  expect(photos.change).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Add photos').hasAttribute('aria-describedby')).toBe(false);
  expect(screen.queryByText(/Canon stores resized WebP/)).toBeNull();
});

it('puts synopsis and rating below titles in both card layouts and hides decorative stars from names', async () => {
  const app = setup('#/', [archiveRow, { ...archiveRow, id: 'unrated', title: 'Blank rating', rating: null }], archiveSeasons, 's');
  await title('Small Hours');
  const cards = [screen.getByRole('link', { name: archiveRow.title }), screen.getByRole('link', { name: `Open episode 1: ${archiveRow.title}` })];
  for (const card of cards) {
    const name = within(card).getByText(archiveRow.title);
    const synopsis = within(card).getByText(archiveRow.synopsis!);
    const rating = within(card).getByText('7/10');
    expect(name.nextElementSibling).toBe(synopsis);
    expect(synopsis.nextElementSibling).toBe(rating.parentElement);
    expect(rating.previousElementSibling?.textContent).toBe('★');
    expect(rating.previousElementSibling?.getAttribute('aria-hidden')).toBe('true');
  }
  expect(within(screen.getByRole('link', { name: 'Blank rating' })).getByText('Not rated').previousElementSibling).toBeNull();
  await app.go(`#/episode/${archiveRow.id}`);
  await title(archiveRow.title);
  expect(screen.queryByText('Episode detail', { exact: true })).toBeNull();
  expect(screen.getByText('Episode details', { exact: true })).toBeTruthy();
  expect(within(screen.getByRole('complementary', { name: 'Episode metadata' })).getByText('7/10').previousElementSibling?.textContent).toBe('★');
});

it('falls back from empty Unassigned without persisting a season change', async () => {
  const app = setup('#/', [original, archiveRow], archiveSeasons, 't');
  await title('Making Maps');
  fireEvent.click(button('Unassigned'));
  await title('Unassigned');
  fireEvent.click(screen.getByRole('link', { name: original.title }));
  await title(original.title);
  fireEvent.click(screen.getByRole('link', { name: 'Edit episode' }));
  await screen.findByLabelText('Season');
  fireEvent.click(button('Move to Trash'));
  await title('Making Maps');
  expect(screen.queryByRole('button', { name: 'Unassigned' })).toBeNull();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  expect(app.store.save).not.toHaveBeenCalled();
  await app.go('#/new');
  expect(value('Season')).toBe('t');
  expect(screen.queryByRole('option', { name: 'Unassigned' })).toBeNull();
});

it('browses ready private photos by season and opens the existing viewer across episodes', async () => {
  const asset = (id: string, position = 0, state: Photo['state'] = 'ready'): Photo => ({ id, position, state, is_cover: false, thumbnail_path: `${id}/thumbnail`, display_path: `${id}/display` });
  const late = { ...archiveRow, id: 'late', title: 'Later source', photos: [asset('late')] };
  const early = { ...archiveRow, ...date('2025-01-01'), id: 'early', title: 'Earlier source', photos: [asset('second', 2), asset('pending', 0, 'pending'), asset('first', 1), asset('removing', 0, 'removing')] };
  const unassigned = { ...original, id: 'loose', title: 'Loose source', photos: [asset('loose')] };
  const trash = { ...original, id: 'trashed', title: 'Trashed source', season_id: 's', trashed_at: '2026-01-02', photos: [asset('trash')] };
  const download = vi.fn<PhotoStore['download']>(async () => { throw Error('Denied'); });
  const app = setup('#/', [late, early, unassigned, trash], archiveSeasons, 's', { download, upload: vi.fn(), remove: vi.fn(), change: vi.fn() });
  await title('Small Hours');
  fireEvent.click(button('Unassigned'));
  download.mockClear();
  const nav = screen.getByRole('navigation', { name: 'Journal' });
  expect(within(nav).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['#/', '#/photos', '#/top-rated', '#/new']);
  fireEvent.click(within(nav).getByRole('link', { name: 'Photos' }));
  await title('Photos');
  expect(value('Photo season')).toBe('s');
  expect(within(nav).getByRole('link', { name: 'Photos' }).getAttribute('aria-current')).toBe('page');
  const gallery = within(screen.getByRole('list', { name: 'Season photos' }));
  expect(gallery.getAllByRole('button').map((item) => item.getAttribute('aria-label'))).toEqual(['Open photo 1 from Earlier source', 'Open photo 2 from Earlier source', 'Open photo 3 from Later source']);
  expect(download.mock.calls.map(([path]) => path)).toEqual(['first/thumbnail', 'second/thumbnail', 'late/thumbnail']);
  const opener = gallery.getByRole('button', { name: 'Open photo 2 from Earlier source' });
  fireEvent.click(opener);
  const viewer = within(screen.getByRole('dialog', { name: 'Photo viewer' }));
  expect(document.activeElement).toBe(viewer.getByRole('button', { name: 'Close photo viewer' }));
  expect(viewer.getByRole('link', { name: 'Earlier source' }).getAttribute('href')).toBe('#/episode/early');
  fireEvent.keyDown(viewer.getByRole('button', { name: 'Close photo viewer' }), { key: 'ArrowRight' });
  expect(viewer.getByText('Photo 3 of 3')).toBeTruthy();
  expect(viewer.getByRole('link', { name: 'Later source' }).getAttribute('href')).toBe('#/episode/late');
  expect(download.mock.calls.map(([path]) => path)).toContain('late/display');
  expect(download.mock.calls.map(([path]) => path).join(' ')).not.toMatch(/pending|removing|trash|loose/);
  fireEvent.keyDown(viewer.getByRole('button', { name: 'Close photo viewer' }), { key: 'Escape' });
  expect(document.activeElement).toBe(opener);
  expect(window.location.hash).toBe('#/photos');
  change('Photo season', 't');
  expect(screen.getByText('No photos in this season.')).toBeTruthy();
  change('Photo season', '');
  expect(screen.getByRole('button', { name: 'Open photo 1 from Loose source' })).toBeTruthy();
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  await app.go('#/episode/early/photos');
  await title('Photo gallery');
  expect(screen.getAllByRole('button', { name: /Open photo/ })).toHaveLength(2);
});

it('uses the higher-resolution private variant for visible mobile Photos tiles', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  try {
    const download = vi.fn<PhotoStore['download']>(async () => { throw Error('Denied'); });
    const photo: Photo = { id: 'cover', position: 1, state: 'ready', is_cover: true, thumbnail_path: 'small.webp', display_path: 'large.webp' };
    setup('#/photos', [{ ...archiveRow, photos: [photo] }], archiveSeasons, 's', { download, upload: vi.fn(), remove: vi.fn(), change: vi.fn() });
    await title('Photos');
    await waitFor(() => expect(download.mock.calls.map(([path]) => path)).toContain('large.webp'));
  } finally { vi.unstubAllGlobals(); }
});

it('defaults to the first valid season, offers no empty Unassigned, and handles no seasons', async () => {
  const app = setup('#/photos', [{ ...original, trashed_at: '2026-01-01' }], [...archiveSeasons].reverse(), 'removed');
  await title('Photos');
  expect(value('Photo season')).toBe('s');
  expect(screen.queryByRole('option', { name: 'Unassigned' })).toBeNull();
  expect(screen.getByText('No photos in this season.')).toBeTruthy();
  await app.go('#/');
  await title('Small Hours');
  expect(app.store.setCurrentSeason).not.toHaveBeenCalled();
  app.view.unmount();
  setup('#/photos', [], []);
  await title('Photos');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByText('No seasons yet.')).toBeTruthy();
  expect(screen.getByText(/Photos will appear here/)).toBeTruthy();
});
