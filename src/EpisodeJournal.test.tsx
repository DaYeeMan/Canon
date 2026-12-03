// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import type { CanonAuth } from './auth';
import { EpisodeCreateConflict, matchesInitialSave, type Episode, type EpisodeStore } from './episodes';
import { createLocationStore } from './location';

const button = (name: string) => screen.getByRole('button', { name });
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const value = (label: string) => (screen.getByLabelText(label, { exact: true }) as HTMLInputElement).value;
function setup(hash = '#/', initial: Episode[] = []) {
  window.history.replaceState(null, '', `/${hash}`);
  let notify!: (identity: string | null) => void;
  let rows = [...initial];
  let sequence = 0;
  const store: EpisodeStore = {
    load: vi.fn(async () => ({ episodes: [...rows], seasons: [{ id: 's', name: 'Small Hours' }] })),
    save: vi.fn(async (fields, base) => {
      const existing = rows.find((row) => row.id === base.id);
      if (base.version === null && existing) {
        if (matchesInitialSave(existing, fields)) return existing;
        throw new EpisodeCreateConflict(existing);
      }
      if (base.version !== null && (!existing || existing.version !== base.version || existing.trashed_at)) return null;
      const next = { ...fields, id: base.id, version: base.version === null ? base.id : String(++sequence), trashed_at: null };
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
    subscribe(listener) { notify = listener; listener('owner'); return () => {}; },
    journal: (id) => id === 'owner' ? store : { ...store, load: async () => ({ episodes: [], seasons: [] }) },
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
  period_kind: 'undated', period_start: null, period_end: null, trashed_at: null, version: 'old' };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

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
  expect(value('Period')).toBe('undated');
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
  change('Period', 'week');
  change('Day in week', '2026-03-12');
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
  await app.identity('other');
  await screen.findByText('Episode not found.');
  expect(screen.queryByDisplayValue('My draft')).toBeNull();
  await app.identity('owner');
  await screen.findByDisplayValue('My draft');
  app.changeRemote({ ...original, title: 'Newer title', storyline: 'Newer text', version: 'newer' });
  fireEvent.click(button('Save'));
  await screen.findByText('Newer title');
  expect(value('Title')).toBe('My draft');
  expect(screen.getByText('Newer text')).toBeTruthy();
  fireEvent.click(button('Start from newer copy'));
  expect(value('Title')).toBe('Newer title');
  expect(screen.getByText('My draft')).toBeTruthy();
  change('Title', 'Intentional carry-over');
  fireEvent.click(button('Save'));
  await screen.findByText('Saved.');
  expect(app.store.save).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Intentional carry-over' }), expect.objectContaining({ version: 'newer' }));
});

const draftKey = (id: string | null, identity = 'owner') => `canon:draft:${JSON.stringify([JSON.stringify(['', identity]), id])}`;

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
  await screen.findByText('Saved.');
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
    app.changeRemote({ ...fields, id, version: id, trashed_at: null });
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
