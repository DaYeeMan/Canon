import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const sql = (file) => readFile(new URL(file, import.meta.url), 'utf8');
let db;
const as = (role, uid = '') => db.exec(`reset role; set request.jwt.claim.sub to '${uid}'; set role ${role}`);
const create = async () => (await db.query("insert into canon_episodes (title) values ('Title only') returning *")).rows[0];
const update = (row, fields) => db.query(`update canon_episodes set ${fields} where id = $1 and version = $2 returning *`, [row.id, row.version]);
const purge = (row) => db.query('delete from canon_episodes where id = $1 and version = $2 returning id', [row.id, row.version]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await sql('./fixture.sql'));
  await db.exec(await sql('../migrations/20261203011428_canon_private_journal.sql'));
  await db.exec(await sql('../migrations/20261203011429_canon_episode_editor.sql'));
  await db.exec(`insert into auth.users values ('${owner}'), ('${other}'); insert into canon_internal.journal_owner (user_id) values ('${owner}')`);
});
afterAll(async () => db?.close());

it('reopens title-only undated after a new authenticated context and rejects a stale edit', async () => {
  await as('authenticated', owner);
  const original = await create();
  expect(original.version).toEqual(expect.any(String));
  await as('anon');
  await expect(db.query('select * from canon_episodes')).rejects.toMatchObject({ code: '42501' });
  await as('authenticated', owner);
  const reopened = (await db.query('select * from canon_episodes where id = $1', [original.id])).rows[0];
  expect(reopened).toMatchObject({ title: 'Title only', period_kind: 'undated', period_start: null, period_end: null, version: original.version });
  const { rows: [newer] } = await update(reopened, "title = 'Newer', storyline = E'First\\n\\nSecond'");
  expect(newer.version).not.toBe(original.version);
  expect(newer.storyline).toBe('First\n\nSecond');
  expect((await update(original, "title = 'Stale'")).rows).toEqual([]);
  await as('authenticated', other);
  expect((await update(newer, "title = 'Other'")).rows).toEqual([]);
  expect((await purge(newer)).rows).toEqual([]);
});

it('blocks direct active deletion, rotates versions through Trash, and only purges the current trashed copy', async () => {
  await as('authenticated', owner);
  const live = await create();
  await expect(db.query('delete from canon_episodes where id = $1', [live.id])).rejects.toMatchObject({ code: '23514' });
  const { rows: [trashed] } = await update(live, 'trashed_at = now()');
  expect(trashed.version).not.toBe(live.version);
  expect((await update(live, "title = 'Stale'")).rows).toEqual([]);
  expect((await update(live, 'trashed_at = now()')).rows).toEqual([]);
  const { rows: [restored] } = await update(trashed, 'trashed_at = null');
  expect(restored.trashed_at).toBeNull();
  expect((await purge(trashed)).rows).toEqual([]);
  expect((await update(trashed, 'trashed_at = null')).rows).toEqual([]);
  const { rows: [again] } = await update(restored, 'trashed_at = now()');
  expect((await purge(again)).rows).toEqual([{ id: live.id }]);
});

it('fails closed without removing photo metadata or private objects', async () => {
  await as('authenticated', owner);
  const live = await create();
  await db.query('insert into canon_episode_photos (episode_id, position) values ($1, 1)', [live.id]);
  await db.query("insert into storage.objects (bucket_id, name) select 'canon-episode-photos', display_path from canon_episode_photos where episode_id = $1", [live.id]);
  await db.query('update canon_episodes set trashed_at = now() where id = $1', [live.id]);
  await expect(db.query('delete from canon_episodes where id = $1', [live.id])).rejects.toMatchObject({ code: '23001' });
  expect((await db.query('select id from canon_episode_photos where episode_id = $1', [live.id])).rows).toHaveLength(1);
  expect((await db.query('select name from storage.objects')).rows).toHaveLength(1);
});

it('honors a client insert id and initial version, and rejects replay even after Trash', async () => {
  const id = '00000000-0000-4000-8000-000000000102';
  await as('authenticated', owner);
  const insert = (title) => db.query('insert into canon_episodes (id, version, owner_id, title) values ($1, $1, $2, $3) returning *', [id, owner, title]);
  const { rows: [created] } = await insert('First submission');
  expect(created).toMatchObject({ id, owner_id: owner, version: id, period_kind: 'undated' });
  await expect(insert('Must not overwrite')).rejects.toMatchObject({ code: '23505' });
  const { rows: [trashed] } = await update(created, 'trashed_at = now()');
  expect(trashed.version).not.toBe(id);
  await expect(insert('Still must not overwrite')).rejects.toMatchObject({ code: '23505' });
  const { rows: [latest] } = await db.query('select * from canon_episodes where id = $1 and owner_id = $2', [id, owner]);
  expect(latest).toMatchObject({ version: trashed.version, title: created.title, trashed_at: trashed.trashed_at });
});

it('upgrades the B+D database to exact optional one-decimal ratings without weakening D guards', async () => {
  await as('authenticated', owner);
  const legacy = (await db.query("insert into canon_episodes (title,rating) values ('Legacy', 8) returning *")).rows[0];
  const unrated = await create();
  await as('postgres');
  await db.exec(await sql('../migrations/20261203011430_canon_decimal_ratings.sql'));
  await as('authenticated', owner);
  const { rows: [preserved] } = await db.query('select rating::text,version from canon_episodes where id = $1', [legacy.id]);
  expect(preserved).toEqual({ rating: '8', version: legacy.version });
  expect((await db.query('select rating from canon_episodes where id = $1', [unrated.id])).rows[0].rating).toBeNull();
  const { rows: [rated] } = await update(legacy, 'rating = 7.5');
  expect(rated.version).not.toBe(legacy.version);
  expect((await db.query('select rating::text, to_json(rating) as wire from canon_episodes where id = $1', [legacy.id])).rows[0])
    .toEqual({ rating: '7.5', wire: 7.5 });
  expect((await update(legacy, 'rating = 9')).rows).toEqual([]);
  for (const bad of ['0', '0.9', '10.1', '7.55', '7.50', 'NaN', 'Infinity', '-Infinity']) {
    await expect(db.query('update canon_episodes set rating = $1::numeric where id = $2', [bad, legacy.id])).rejects.toMatchObject({ code: '23514' });
  }
  for (const allowed of ['1', '10.0', null]) {
    expect((await db.query('update canon_episodes set rating = $1::numeric where id = $2 returning rating::text', [allowed, legacy.id])).rows[0].rating).toBe(allowed);
  }
  const { rows: [current] } = await db.query('select id,version from canon_episodes where id = $1', [legacy.id]);
  await expect(purge(current)).rejects.toMatchObject({ code: '23514' });
  await as('authenticated', other);
  expect((await db.query('update canon_episodes set rating = 7.5 where id = $1 returning id', [legacy.id])).rows).toEqual([]);
});
