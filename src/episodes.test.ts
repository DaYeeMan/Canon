import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { createEpisodeStore, type Episode, type EpisodeFields } from './episodes';

const id = '00000000-0000-4000-8000-000000000101';
const owner = '00000000-0000-4000-8000-000000000001';
const fields: EpisodeFields = { title: 'One episode', synopsis: null, storyline: null, season_id: null, rating: null,
  period_kind: 'undated', period_start: null, period_end: null };
const attempt = { id, version: null };

it.each(['unchanged', 'different draft', 'newer', 'trashed'] as const)('retries a lost insert acknowledgement without overwriting the %s copy', async (state) => {
  let row: Episode | undefined;
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const endpoint = new URL(String(input));
    expect(endpoint.pathname).toBe('/rest/v1/canon_episodes');
    requests.push(init!.method!);
    if (init!.method === 'POST') {
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ id, owner_id: owner, version: id });
      expect(new Headers(init?.headers).get('prefer')).not.toMatch(/merge-duplicates/);
      if (row) return Response.json({ code: '23505', message: 'duplicate id' }, { status: 409 });
      row = { ...fields, id: body.id, version: body.version, trashed_at: null, created_at: '2026-12-03T00:00:00Z' };
      throw new TypeError('lost acknowledgement after commit');
    }
    expect(init!.method).toBe('GET');
    expect(endpoint.searchParams.get('id')).toBe(`eq.${id}`);
    expect(endpoint.searchParams.get('owner_id')).toBe(`eq.${owner}`);
    return Response.json([row]);
  };
  const client = createClient('https://canon-test.example.invalid', 'sb_publishable_synthetic', { accessToken: async () => 'synthetic', global: { fetch } });
  const store = createEpisodeStore(client, owner);
  await expect(store.save(fields, attempt)).rejects.toMatchObject({ message: expect.stringContaining('lost acknowledgement') });
  expect(row).toMatchObject({ id, version: id });
  if (state === 'newer') row = { ...row!, version: 'updated-version', title: 'A newer copy' };
  if (state === 'trashed') row = { ...row!, version: 'trashed-version', trashed_at: '2026-12-03' };
  if (state === 'unchanged') await expect(store.save(fields, attempt)).resolves.toEqual(row);
  else await expect(store.save(state === 'different draft' ? { ...fields, title: 'Edited after failure' } : fields, attempt))
    .rejects.toMatchObject({ episode: row });
  expect(requests).toEqual(['POST', 'POST', 'GET']);
});

it('reads settings and archives as the signed-in owner, and scopes explicit season writes', async () => {
  const season = { id, name: 'Synthetic season', created_at: '2026-01-01T00:00:00Z' };
  let current: string | null | undefined;
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').at(-1);
    const method = init?.method;
    if (method !== 'POST') expect(url.searchParams.get('owner_id')).toBe(`eq.${owner}`);
    if (table === 'canon_seasons' && method !== 'DELETE') expect(url.searchParams.get('select')).toBe('id,name,created_at');
    if (method === 'GET') {
      if (table === 'canon_journal_settings') return Response.json(current === undefined ? [] : [{ current_season_id: current }]);
      if (table === 'canon_episodes') {
        expect(url.searchParams.get('select')).toMatch(/rating/);
        expect(url.searchParams.get('select')).toMatch(/created_at/);
      }
      return Response.json(table === 'canon_seasons' && !url.searchParams.has('id') ? [season] : []);
    }
    writes.push(`${method} ${table}`);
    const body = JSON.parse(String(init?.body ?? 'null'));
    if (table === 'canon_journal_settings') {
      expect(method).toBe('POST');
      expect(url.searchParams.get('on_conflict')).toBe('owner_id');
      expect(body).toEqual({ owner_id: owner, current_season_id: body.current_season_id });
      current = body.current_season_id;
      return Response.json({ current_season_id: current });
    }
    expect(table).toBe('canon_seasons');
    if (method === 'POST') expect(body).toEqual({ name: season.name, owner_id: owner });
    else expect(url.searchParams.get('id')).toBe(`eq.${id}`);
    if (method === 'DELETE') return Response.json({ code: '23001', message: 'referenced' }, { status: 409 });
    return Response.json(method === 'PATCH' ? [{ ...season, ...body }] : season);
  };
  const client = createClient('https://canon-test.example.invalid', 'sb_publishable_synthetic', { accessToken: async () => 'synthetic', global: { fetch } });
  const store = createEpisodeStore(client, owner);
  expect((await store.load()).currentSeasonId).toBeNull();
  expect(await store.createSeason(season.name)).toEqual(season);
  expect(await store.renameSeason(id, 'Renamed')).toEqual({ ...season, name: 'Renamed' });
  expect(await store.setCurrentSeason(id)).toBe(id);
  expect((await createEpisodeStore(client, owner).load()).currentSeasonId).toBe(id);
  await expect(store.deleteSeason(id)).rejects.toMatchObject({ name: 'SeasonInUse' });
  expect(await store.setCurrentSeason(null)).toBeNull();
  expect(writes).toEqual(['POST canon_seasons', 'PATCH canon_seasons', 'POST canon_journal_settings', 'DELETE canon_seasons', 'POST canon_journal_settings']);
});

it('releases only a matching legacy landing season when the settings foreign key blocks its deletion', async () => {
  const calls: string[] = [];
  let blocked = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.searchParams.get('owner_id')).toBe(`eq.${owner}`);
    calls.push(`${init?.method} ${url.pathname.split('/').at(-1)}`);
    if (init?.method === 'DELETE') return blocked ? Response.json({ code: '23503',
      message: 'foreign key constraint "canon_journal_settings_current_season_id_owner_id_fkey"' }, { status: 409 }) : Response.json([{ id }]);
    expect(init?.method).toBe('PATCH');
    expect(url.searchParams.get('current_season_id')).toBe(`eq.${id}`);
    expect(JSON.parse(String(init?.body))).toEqual({ current_season_id: null });
    blocked = false;
    return new Response(null, { status: 204 });
  };
  const client = createClient('https://canon-test.example.invalid', 'sb_publishable_synthetic', { accessToken: async () => 'synthetic', global: { fetch } });
  await expect(createEpisodeStore(client, owner).deleteSeason(id)).resolves.toBe(true);
  expect(calls).toEqual(['DELETE canon_seasons', 'PATCH canon_journal_settings', 'DELETE canon_seasons']);
});

it('saves rating changes or clears via the same guarded episode update, not settings', async () => {
  let rating: number | null = 7.5;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/rest/v1/canon_episodes');
    expect(init?.method).toBe('PATCH');
    for (const [key, value] of Object.entries({ id: `eq.${id}`, owner_id: `eq.${owner}`, version: 'eq.old', trashed_at: 'is.null' })) {
      expect(url.searchParams.get(key)).toBe(value);
    }
    expect(JSON.parse(String(init?.body))).toEqual({ ...fields, rating });
    return Response.json([{ ...fields, id, rating, version: 'new' }]);
  };
  const client = createClient('https://canon-test.example.invalid', 'sb_publishable_synthetic', { accessToken: async () => 'synthetic', global: { fetch } });
  const store = createEpisodeStore(client, owner);
  const base = { id, version: 'old', trashed_at: null };
  expect((await store.save({ ...fields, rating }, base))?.rating).toBe(7.5);
  rating = null;
  expect((await store.save({ ...fields, rating }, base))?.rating).toBeNull();
});

it.each([[true, 200, true], [false, 200, false], [null, 200, false], ['true', 200, false], [{ code: 'PGRST202' }, 404, false]] as const)(
  'uses only the scalar owner capability RPC (body %j, HTTP %i)', async (body, status, allowed) => {
    const signal = new AbortController().signal;
    const requests: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      requests.push(new URL(String(input)).pathname);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({});
      expect(init?.signal).toBe(signal);
      return Response.json(body, { status });
    };
    const client = createClient('https://canon-test.example.invalid', 'sb_publishable_synthetic', { accessToken: async () => 'synthetic', global: { fetch } });
    const store = createEpisodeStore(client, owner);
    expect(await store.canBackup!(signal)).toBe(allowed);
    expect(requests).toEqual(['/rest/v1/rpc/canon_can_backup']);
  },
);
