import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { createEpisodeStore, type Episode, type EpisodeFields } from './episodes';

const id = '00000000-0000-4000-8000-000000000101';
const owner = '00000000-0000-4000-8000-000000000001';
const fields: EpisodeFields = { title: 'One episode', synopsis: null, storyline: null, season_id: null,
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
      row = { ...fields, id: body.id, version: body.version, trashed_at: null };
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
