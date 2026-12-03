import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const bucket = 'canon-episode-photos';
const sql = (file) => readFile(new URL(file, import.meta.url), 'utf8');
let db;
const as = (role, uid = '') => db.exec(`reset role; set request.jwt.claim.sub to '${uid}'; set role ${role}`);
const create = async () => (await db.query("insert into canon_episodes (title) values ('Synthetic') returning *")).rows[0];
const change = async (row, operation, photo = null, order = null, cover = null) =>
  (await db.query('select canon_change_photos($1,$2,$3,$4,$5,$6) as result', [row.id, row.version, operation, photo, order, cover])).rows[0].result;
const put = (path) => db.query('insert into storage.objects (bucket_id, name) values ($1,$2)', [bucket, path]);
const remove = (path) => db.query('delete from storage.objects where bucket_id = $1 and name = $2 returning name', [bucket, path]);
const photo = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
async function add(row, id) {
  const result = await change(row, 'reserve', id);
  const entry = result.photos.find((item) => item.id === id);
  await put(entry.display_path);
  await put(entry.thumbnail_path);
  return change({ ...row, ...result }, 'publish', id);
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await sql('./fixture.sql'));
  for (const name of ['28_canon_private_journal', '29_canon_episode_editor', '30_canon_decimal_ratings', '31_canon_photo_lifecycle']) {
    await db.exec(await sql(`../migrations/202612030114${name}.sql`));
  }
  const { rows: [inspection] } = await db.query(await sql('./photos-inspect.sql'));
  expect(Object.values(inspection)).toEqual(Array(6).fill(true));
  await db.exec(`insert into auth.users values ('${owner}'), ('${other}'); insert into canon_internal.journal_owner (user_id) values ('${owner}')`);
});
afterAll(async () => db?.close());

it('guards reservations with the episode revision and the eight-photo cap, then atomically orders and selects the cover', async () => {
  await as('authenticated', owner);
  const row = await create();
  let state = { ...row, ...await add(row, photo(1)) };
  expect(await change(row, 'reserve', photo(2))).toBeNull();
  expect(state.photos[0]).toMatchObject({ state: 'ready', is_cover: false, position: 1 });
  for (let n = 2; n <= 8; n++) state = { ...state, ...await add(state, photo(n)) };
  await expect(change(state, 'reserve', photo(9))).rejects.toMatchObject({ code: '23514' });
  const order = state.photos.map(({ id }) => id).reverse();
  const arranged = { ...state, ...await change(state, 'layout', null, order, photo(1)) };
  expect(arranged.photos.map(({ id }) => id)).toEqual(order);
  expect(arranged.photos.find(({ is_cover }) => is_cover).id).toBe(photo(1));
  expect(await change(state, 'remove', photo(1))).toBeNull();
  const discarded = await change(arranged, 'remove', photo(1));
  expect(discarded.photos.filter(({ state }) => state === 'ready').map(({ id }) => id)).toEqual(order.slice(0, -1));
  expect(discarded.photos.some(({ is_cover }) => is_cover)).toBe(false);
  await expect(change({ ...row, ...discarded }, 'sweep', photo(1))).rejects.toMatchObject({ code: '23514' });
});

it('allows only canonical paths and the owner, and cannot publish a partial upload', async () => {
  await as('authenticated', owner);
  const row = await create();
  const id = photo(100);
  const reserved = { ...row, ...await change(row, 'reserve', id) };
  const [p] = reserved.photos;
  expect(p.display_path).toBe(`${owner}/${row.id}/${id}/display.webp`);
  expect(p.thumbnail_path).toBe(`${owner}/${row.id}/${id}/thumbnail.webp`);
  for (const path of [p.display_path.replace(owner, other), p.display_path.replace('display.webp', 'original.jpg')]) {
    await expect(put(path)).rejects.toMatchObject({ code: '42501' });
  }
  await put(p.display_path);
  await expect(change(reserved, 'publish', id)).rejects.toMatchObject({ code: '23514' });
  await put(p.thumbnail_path);
  const live = { ...reserved, ...await change(reserved, 'publish', id) };
  expect((await remove(p.display_path)).rows).toEqual([]);
  await expect(db.query('delete from canon_episode_photos where id = $1', [id])).rejects.toMatchObject({ code: '42501' });
  for (const [role, uid] of [['authenticated', other], ['anon', '']]) {
    await as(role, uid);
    if (role === 'anon') {
      await expect(db.query('select id from canon_episode_photos')).rejects.toMatchObject({ code: '42501' });
      await expect(change(live, 'remove', id)).rejects.toMatchObject({ code: '42501' });
    } else {
      expect((await db.query('select id from canon_episode_photos')).rows).toEqual([]);
      expect(await change(live, 'remove', id)).toBeNull();
    }
    for (const path of [p.display_path, p.thumbnail_path]) {
      expect((await db.query('select name from storage.objects where bucket_id = $1 and name = $2', [bucket, path])).rows).toEqual([]);
      await expect(put(path)).rejects.toMatchObject({ code: '42501' });
      expect((await remove(path)).rows).toEqual([]);
    }
  }
});

it('retains both variants in Trash and only sweeps metadata after explicit purge and Storage removal', async () => {
  await as('authenticated', owner);
  const row = await create();
  const live = { ...row, ...await add(row, photo(200)) };
  const [p] = live.photos;
  const trash = async () => (await db.query('update canon_episodes set trashed_at = now() where id = $1 returning *', [row.id])).rows[0];
  const trashed = await trash();
  expect(await change(trashed, 'remove', p.id)).toBeNull();
  expect((await remove(p.thumbnail_path)).rows).toEqual([]);
  const restored = (await db.query('update canon_episodes set trashed_at = null where id = $1 returning *', [row.id])).rows[0];
  expect(await change(trashed, 'purge')).toBeNull();
  expect((await db.query('select name from storage.objects where name in ($1,$2)', [p.display_path, p.thumbnail_path])).rows).toHaveLength(2);
  expect(await change(restored, 'purge')).toBeNull();
  const started = { ...await trash() };
  Object.assign(started, await change(started, 'purge'));
  await expect(db.query('update canon_episodes set trashed_at = null where id = $1', [row.id])).rejects.toMatchObject({ code: '23514' });
  expect((await remove(p.display_path)).rows).toHaveLength(1);
  await expect(change(started, 'sweep', p.id)).rejects.toMatchObject({ code: '23514' });
  expect((await remove(p.thumbnail_path)).rows).toHaveLength(1);
  const finished = await change(started, 'sweep', p.id);
  expect(finished.photos).toEqual([]);
  expect((await db.query('delete from canon_episodes where id = $1 and version = $2 returning id', [row.id, finished.version])).rows).toEqual([{ id: row.id }]);
});
