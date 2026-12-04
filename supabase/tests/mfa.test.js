import { readFile, readdir } from 'node:fs/promises';
import { URL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [owner, other, season, episode, ready, pending, removing, newPhoto] = Array.from({ length: 8 }, (_, i) => uuid(i + 1));
const bucket = 'canon-episode-photos';
const path = (photo, variant = 'display') => `${owner}/${episode}/${photo}/${variant}.webp`;
const tables = ['canon_seasons', 'canon_journal_settings', 'canon_episodes', 'canon_episode_photos'];
let db, revision;

async function as(role, claims = {}) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role, ...claims })]);
  await db.exec(`set role ${role}`);
}

const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const ownerCheck = async () => (await db.query('select canon_internal.is_journal_owner() as allowed')).rows[0].allowed;
const capability = async () => (await db.query('select public.canon_can_backup() as allowed')).rows[0].allowed;
const snapshot = async () => (await db.query('select public.canon_backup_snapshot() as snapshot')).rows[0].snapshot;
const reserve = async (version) => (await db.query("select public.canon_change_photos($1,$2,'reserve',$3) as payload", [episode, version, newPhoto])).rows[0].payload;
const upload = (name) => db.query('insert into storage.objects (bucket_id, name) values ($1,$2) returning name', [bucket, name]);
const cleanUp = () => db.query('delete from storage.objects where bucket_id = $1 and name = $2 returning name', [bucket, path(removing)]);
const insertEpisode = () => db.query("insert into public.canon_episodes (id, owner_id, title) values ($1,$2,'Synthetic new episode') returning version", [uuid(10), owner]);
const updateEpisode = () => db.query("update public.canon_episodes set title = 'Synthetic updated episode' where id = $1 returning version", [episode]);
const forbidden = { code: '42501' };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await readFile(new URL('./fixture.sql', import.meta.url), 'utf8'));
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).sort()) await db.exec(await readFile(new URL(name, migrations), 'utf8'));
  await db.query('insert into auth.users values ($1),($2)', [owner, other]);
  await db.query('insert into canon_internal.journal_owner (user_id) values ($1)', [owner]);
  await db.query("insert into canon_seasons (id,owner_id,name) values ($1,$2,'Synthetic season')", [season, owner]);
  await db.query('insert into canon_journal_settings values ($1,$2)', [owner, season]);
  ({ rows: [{ version: revision }] } = await db.query("insert into canon_episodes (id,owner_id,season_id,title) values ($1,$2,$3,'Synthetic episode') returning version", [episode, owner, season]));
  await db.query(`insert into canon_episode_photos (id,episode_id,owner_id,position,state) values
    ($1,$4,$5,1,'ready'), ($2,$4,$5,2,'pending'), ($3,$4,$5,null,'removing')`, [ready, pending, removing, episode, owner]);
  for (const object of [path(ready), path(ready, 'thumbnail'), path(removing)]) await upload(object);
  // Even another permissive Storage policy must not reopen the Canon bucket.
  await db.exec('create policy fixture_permissive on storage.objects for all to public using (true) with check (true)');
});
afterAll(async () => { await db?.close(); });

it('makes the owner gate and unchanged client-role grants visible in the read-only inspection', async () => {
  await as('postgres');
  const { rows } = await db.query(await readFile(new URL('./mfa-inspect.sql', import.meta.url), 'utf8'));
  expect(rows).toEqual([{
    owner_gate_definition: expect.stringContaining("'aal2'"),
    owner_gate_available_to_policies: true,
    backup_grants_restricted_to_authenticated: true,
    restore_grants_restricted_to_service_role: true,
  }]);
});

describe.each([
  ['the AAL1 owner', { sub: owner, aal: 'aal1', amr: [{ method: 'password', timestamp: 1 }] }],
  ['the AAL1 owner in password recovery (OTP)', { sub: owner, aal: 'aal1', amr: [{ method: 'otp', timestamp: 1 }] }],
  ['the AAL1 owner in password recovery (recovery)', { sub: owner, aal: 'aal1', amr: [{ method: 'recovery', timestamp: 1 }] }],
  ['the owner without an AAL claim', { sub: owner }],
  ['the owner with a null AAL claim', { sub: owner, aal: null }],
  ['an unrelated AAL2 user', { sub: other, aal: 'aal2' }],
  ['an AAL2 request without a subject', { aal: 'aal2' }],
])('%s', (_name, claims) => {
  beforeEach(() => as('authenticated', claims));

  it('cannot read or write journal tables', async () => {
    for (const table of tables) expect(await count(table)).toBe(0);
    await expect(insertEpisode()).rejects.toMatchObject(forbidden);
    expect((await updateEpisode()).rows).toEqual([]);
  });

  it('cannot read, upload, or delete Canon Storage objects', async () => {
    expect(await count('storage.objects')).toBe(0);
    await expect(upload(path(pending))).rejects.toMatchObject(forbidden);
    expect((await cleanUp()).rows).toEqual([]);
  });

  it('cannot reserve a photo via RPC', async () => {
    await db.exec('begin');
    try {
      expect(await reserve(revision)).toBeNull();
    } finally {
      await db.exec('rollback');
    }
  });

  it('cannot get backup capability or a snapshot', async () => {
    expect(await capability()).toBe(false);
    await expect(snapshot()).rejects.toMatchObject(forbidden);
  });

  it('gets false, not SQL null, from the shared gate', async () => {
    expect(await ownerCheck()).toBe(false);
  });
});

it('denies anonymous callers while keeping Storage policies executable', async () => {
  await as('anon');
  expect(await ownerCheck()).toBe(false);
  for (const table of tables) await expect(count(table)).rejects.toMatchObject(forbidden);
  await expect(insertEpisode()).rejects.toMatchObject(forbidden);
  expect(await count('storage.objects')).toBe(0);
  await expect(upload(path(pending))).rejects.toMatchObject(forbidden);
  expect((await cleanUp()).rows).toEqual([]);
  await expect(reserve(revision)).rejects.toMatchObject(forbidden);
  await expect(capability()).rejects.toMatchObject(forbidden);
  await expect(snapshot()).rejects.toMatchObject(forbidden);
});

it('allows the AAL2 owner to use journal rows, Storage, photo RPC and backup', async () => {
  await as('authenticated', { sub: owner, aal: 'aal2' });
  await db.exec('begin');
  try {
    expect(await ownerCheck()).toBe(true);
    for (const table of tables) expect(await count(table)).toBe(table.endsWith('_photos') ? 3 : 1);
    expect((await insertEpisode()).rows).toHaveLength(1);
    const { rows: [{ version }] } = await updateEpisode();
    expect((await db.query('select name from storage.objects where bucket_id = $1 order by name', [bucket])).rows).toEqual(
      [path(ready), path(ready, 'thumbnail'), path(removing)].sort().map((name) => ({ name })),
    );
    for (const variant of ['display', 'thumbnail']) {
      const name = path(pending, variant);
      expect((await upload(name)).rows).toEqual([{ name }]);
    }
    expect((await cleanUp()).rows).toEqual([{ name: path(removing) }]);
    expect((await reserve(version)).photos).toContainEqual(expect.objectContaining({ id: newPhoto, state: 'pending' }));
    expect(await capability()).toBe(true);
    expect((await snapshot()).journal.episodes).toContainEqual(expect.objectContaining({ id: episode, title: 'Synthetic updated episode' }));
    await expect(db.query('select * from canon_internal.journal_owner')).rejects.toMatchObject(forbidden);
  } finally {
    await db.exec('rollback');
  }
});