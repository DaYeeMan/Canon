import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const sql = (file) => readFile(new URL(file, import.meta.url), 'utf8');
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const episode = '00000000-0000-4000-8000-000000000101';
const season = '00000000-0000-4000-8000-000000000201';
const photo = '00000000-0000-4000-8000-000000000301';
const display = `${owner}/${episode}/${photo}/display.webp`;
const thumbnail = `${owner}/${episode}/${photo}/thumbnail.webp`;
const bucket = 'canon-episode-photos';
let db;
async function as(role, uid = '') {
  await db.exec(`reset role; set request.jwt.claim.sub to '${uid}'; set role ${role};`);
}
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const rejected = (query, code = '42501') => expect(db.exec(query)).rejects.toMatchObject({ code });

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await sql('./fixture.sql'));
  await db.exec(await sql('../migrations/20261203011428_canon_private_journal.sql'));
  expect((await db.query(await sql('./hosted-inspect.sql'))).rows).toEqual([{
    journal_rls_enabled:true, private_webp_bucket:true, storage_policies_installed:true, no_owner_provisioned:true,
  }]);
  await db.exec(`insert into auth.users values ('${owner}'), ('${other}');
    insert into canon_internal.journal_owner (user_id) values ('${owner}');`);
  await as('authenticated', owner);
  await db.exec(`insert into canon_seasons (id, name) values ('${season}', 'Small Hours');
    insert into canon_journal_settings (current_season_id) values ('${season}');
    insert into canon_episodes (id, season_id, title) values ('${episode}', '${season}', 'Synthetic episode');
    insert into canon_episode_photos (id, episode_id, position, is_cover) values ('${photo}', '${episode}', 1, true);
    insert into storage.objects (bucket_id, name) values ('${bucket}', '${display}'), ('${bucket}', '${thumbnail}');`);
});
afterAll(async () => { await db?.close(); });

describe('Canon private journal and media policies', () => {
  it('lets the allowlisted owner browse, update, and manage both variants', async () => {
    await as('authenticated', owner);
    for (const table of ['canon_seasons','canon_journal_settings','canon_episodes','canon_episode_photos']) {
      expect(await count(table)).toBe(1);
    }
    expect(await count('storage.objects')).toBe(2);
    await db.exec("update canon_episodes set rating = 8 where title = 'Synthetic episode';");
    expect((await db.query('select rating from canon_episodes')).rows[0].rating).toBe(8);
    expect((await db.query(`delete from storage.objects where name = '${thumbnail}' returning name`)).rows).toEqual([{name:thumbnail}]);
    await db.exec(`insert into storage.objects (bucket_id, name) values ('${bucket}', '${thumbnail}')`);
    await rejected(`insert into storage.objects (bucket_id,name) values ('${bucket}','${owner}/${episode}/${photo}/original.png')`);
    await rejected('select * from canon_internal.journal_owner');
  });
  it('hides all journal rows and both objects from an unrelated authenticated account', async () => {
    await as('authenticated', other);
    for (const table of ['canon_seasons','canon_journal_settings','canon_episodes','canon_episode_photos','storage.objects']) {
      expect(await count(table)).toBe(0);
    }
    await rejected("insert into canon_episodes (title) values ('Not the owner')");
    await rejected(`insert into canon_seasons (owner_id,name) values ('${owner}','Spoofed owner')`);
    await rejected(`insert into storage.objects (bucket_id, name) values ('${bucket}', '${display}')`);
    expect((await db.query(`update canon_episodes set title = 'Wrong' where id = '${episode}' returning id`)).rows).toEqual([]);
    expect((await db.query(`delete from storage.objects where name = '${thumbnail}' returning name`)).rows).toEqual([]);
  });
  it('denies signed-out record access and hides both private media variants', async () => {
    await as('anon');
    for (const table of ['canon_seasons','canon_journal_settings','canon_episodes','canon_episode_photos']) {
      await expect(count(table)).rejects.toMatchObject({code:'42501'});
    }
    expect(await count('storage.objects')).toBe(0);
    await rejected(`insert into storage.objects (bucket_id, name) values ('${bucket}', '${display}')`);
  });
  it('keeps Canon media inaccessible under an unrelated permissive storage policy', async () => {
    await db.exec('reset role; create policy fixture_permissive on storage.objects for select to public using (true)');
    try {
      await as('authenticated', other);
      expect(await count('storage.objects')).toBe(0);
      await as('anon');
      expect(await count('storage.objects')).toBe(0);
    } finally {
      await db.exec('reset role; drop policy fixture_permissive on storage.objects');
    }
  });
  it('stores inclusive periods, allows overlaps, and rejects wrong boundaries', async () => {
    await as('authenticated', owner);
    await db.exec(`insert into canon_episodes (title, period_kind, period_start, period_end) values
      ('Day','day','2026-03-12','2026-03-12'), ('Week','week','2026-03-09','2026-03-15'),
      ('Month','month','2024-02-01','2024-02-29'), ('Range','custom','2026-03-10','2026-03-15');`);
    const out = await db.query("select period_start::text as start, period_end::text as finish from canon_episodes where title = 'Week'");
    expect(out.rows).toEqual([{start:'2026-03-09',finish:'2026-03-15'}]);
    await rejected("insert into canon_episodes (title,period_kind,period_start,period_end) values ('Bad week','week','2026-03-10','2026-03-16')",'23514');
    await rejected("insert into canon_episodes (title,period_kind,period_start) values ('Partial date','day','2026-03-12')",'23514');
    await rejected("insert into canon_episodes (title,period_kind,period_start,period_end) values ('Infinite','custom','-infinity','infinity')",'23514');
    await rejected("insert into canon_episodes (title,rating) values ('Bad rating',11)",'23514');
  });
  it('protects a season with episodes and preserves photo identity after unassigning', async () => {
    await as('authenticated', owner);
    await rejected(`delete from canon_seasons where id = '${season}'`,'23001');
    await db.exec(`update canon_episodes set season_id = null where id = '${episode}'`);
    expect(await count('storage.objects')).toBe(2);
    expect((await db.query(`select display_path from canon_episode_photos where id = '${photo}'`)).rows[0].display_path).toBe(display);
    await db.exec(`update canon_episodes set season_id = '${season}' where id = '${episode}'`);
  });
  it('enforces gallery slots and one selected cover per episode', async () => {
    await as('authenticated', owner);
    await rejected(`insert into canon_episode_photos (episode_id, position) values ('${episode}',9)`,'23514');
    await rejected(`insert into canon_episode_photos (episode_id, position) values ('${episode}',1)`,'23505');
    await rejected(`insert into canon_episode_photos (episode_id, position,is_cover) values ('${episode}',2,true)`,'23505');
  });
});
