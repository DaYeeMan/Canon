/* global AbortController */
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { backupMedia, createBackup, readBackup } from '../../src/backup.ts';
import { coverPhoto } from '../../src/photos.ts';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [owner, target, sourceOther, season, emptySeason, day, week, month, custom, undated, trash, p1, p2, p3, pTrash, pPending] = Array.from({ length: 16 }, (_, i) => uuid(i + 1));
const fixture = new URL('./fixture.sql', import.meta.url);
const migrations = new URL('../migrations/', import.meta.url);
const bucket = 'canon-episode-photos';
// 1×1 static synthetic WebP.
const webp = Uint8Array.from(Buffer.from('UklGRi4AAABXRUJQVlA4ICIAAAAwAQCdASoBAAEAAgA0JaAAA3AA/uP/f//hWv60P7ecnQAA', 'base64'));
let db, destination;
const run = uuid(40), alternate = uuid(41), spare = uuid(42), fingerprint = 'b'.repeat(64);
const empty = { version: 1, seasons: [], settings: null, episodes: [] };
async function as(conn, role, uid) {
  await conn.exec('reset role');
  await conn.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({
    role, sub: uid, aal: uid && role === 'authenticated' ? 'aal2' : undefined,
  })]);
  await conn.exec(`set role ${role}`);
}
const snapshot = async (conn) => (await conn.query('select canon_backup_snapshot() as value')).rows[0].value;
const restore = async (action, archive, conn = destination, id = run, who = target, sha = fingerprint) =>
  (await conn.query('select canon_backup_restore($1,$2,$3,$4,$5::jsonb) as value', [action, id, who, sha, JSON.stringify(archive)])).rows[0].value;
const optIn = (conn, who) => conn.query("insert into canon_internal.backup_restore_destination (project_ref,owner_id) values ('woiydpfifrkxkgwikxbq',$1)", [who]);

async function install(uid) {
  const conn = new PGlite();
  await conn.exec(await readFile(fixture, 'utf8'));
  for (const name of (await readdir(migrations)).sort()) await conn.exec(await readFile(new URL(name, migrations), 'utf8'));
  await conn.query('insert into auth.users values ($1), ($2)', [uid, sourceOther]);
  await conn.query('insert into canon_internal.journal_owner (user_id) values ($1)', [uid]);
  return conn;
}

beforeAll(async () => { db = await install(owner); destination = await install(target); }, 120000);
afterAll(async () => { await db?.close(); await destination?.close(); });

it('exposes only a caller-specific Backup capability to authenticated roles, including the empty owner', async () => {
  const canBackup = async () => (await db.query('select public.canon_can_backup() as allowed')).rows[0].allowed;
  await as(db, 'anon');
  await expect(canBackup()).rejects.toMatchObject({ code: '42501' });
  await as(db, 'service_role', owner);
  await expect(canBackup()).rejects.toMatchObject({ code: '42501' });
  await as(db, 'authenticated');
  expect(await canBackup()).toBe(false);
  await as(db, 'authenticated', sourceOther);
  expect(await canBackup()).toBe(false);
  await expect(db.query('select * from canon_internal.journal_owner')).rejects.toMatchObject({ code: '42501' });
  await as(db, 'authenticated', owner);
  expect(await canBackup()).toBe(true);
  await expect(db.query('select * from canon_internal.journal_owner')).rejects.toMatchObject({ code: '42501' });
  const noMedia = () => { throw new Error('Empty backup must not request any media'); };
  const zip = await createBackup(() => snapshot(db), noMedia, new AbortController().signal);
  expect(readBackup(zip).journal).toEqual(empty);
});

it('permits snapshot only for the verified owner and restore only for the operator', async () => {
  await as(db, 'anon');
  await expect(snapshot(db)).rejects.toMatchObject({ code: '42501' });
  await as(db, 'authenticated', sourceOther);
  await expect(snapshot(db)).rejects.toMatchObject({ code: '42501' });
  await as(db, 'authenticated', owner);
  const empty = await snapshot(db);
  expect(empty.journal).toEqual({ version: 1, seasons: [], settings: null, episodes: [] });
  await expect(restore('preflight', empty.journal, db)).rejects.toMatchObject({ code: '42501' });
  await as(db, 'service_role');
  await expect(restore('preflight', empty.journal, db)).rejects.toThrow(/opt.in/i);
  await expect(optIn(db, owner)).rejects.toMatchObject({ code: '42501' });
  await expect(db.query('select * from canon_internal.backup_restore_runs')).rejects.toMatchObject({ code: '42501' });
  await as(db, 'anon');
  await expect(restore('preflight', empty.journal, db)).rejects.toMatchObject({ code: '42501' });
  await as(db, 'authenticated', sourceOther);
  await expect(restore('begin', empty.journal, db)).rejects.toMatchObject({ code: '42501' });
  await expect(optIn(db, owner)).rejects.toMatchObject({ code: '42501' });
});

it('round-trips synthetic ZIP into PostgreSQL with both covers, all periods and exact metadata', async () => {
  await as(db, 'postgres');
  await db.query(`insert into canon_seasons(id,owner_id,name,created_at) values
    ($1,$3,'Chosen','2026-01-01T00:00:00.000002Z'), ($2,$3,'Empty','2026-01-01T00:00:00.000001Z')`, [season, emptySeason, owner]);
  await db.query('insert into canon_journal_settings values ($1,$2)', [owner, season]);
  await db.query(`insert into canon_episodes(id,owner_id,season_id,title,synopsis,storyline,rating,period_kind,period_start,period_end,created_at,trashed_at) values
    ($1,$9,$8,'Day','Blurb',E'First\n\nSecond',7.5,'day','2024-02-29','2024-02-29','2026-01-01T00:00:00.000003Z',null),
    ($2,$9,$8,'Week',null,null,10,'week','2024-02-26','2024-03-03','2026-01-01T00:00:00.000002Z',null),
    ($3,$9,$8,'Month',null,null,1,'month','2024-02-01','2024-02-29',now(),null),
    ($4,$9,null,'Custom',null,null,null,'custom','2023-12-31','2024-03-04',now(),null),
    ($5,$9,null,'Undated',null,null,null,'undated',null,null,now(),null),
    ($6,$9,$8,'Trash only',null,null,null,'undated',null,null,now(),now()),
    ($7,$9,$8,'Another day',null,null,null,'day','2024-02-29','2024-02-29','2026-01-01T00:00:00.000001Z',null)`,
  [day, week, month, custom, undated, trash, uuid(30), season, owner]);
  await db.query(`insert into canon_episode_photos(id,episode_id,owner_id,position,is_cover,state) values
    ($1,$6,$9,5,false,'ready'),($2,$6,$9,2,true,'ready'),($3,$7,$9,3,false,'ready'),($4,$8,$9,1,true,'ready'),($5,$6,$9,1,false,'pending')`,
  [p1,p2,p3,pTrash,pPending,day,week,trash,owner]);
  // Only the test double for Storage API object metadata uses fixture SQL. Byte payloads are compared independently.
  const files = new Map();
  for (const [episode, photo] of [[day,p1],[day,p2],[week,p3],[trash,pTrash],[day,pPending]]) for (const variant of ['display','thumbnail']) {
    const path = `${owner}/${episode}/${photo}/${variant}.webp`;
    files.set(path, webp);
    await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, path]);
  }
  await as(db, 'authenticated', owner);
  const zip = await createBackup(() => snapshot(db), async (e,p,v) => files.get(`${owner}/${e}/${p}/${v}.webp`), new AbortController().signal);
  expect(new TextDecoder().decode(zip)).not.toMatch(/Trash only|owner_id|display_path/);
  const { journal, media } = readBackup(zip);
  expect(journal.settings).toEqual({ current_season_id: season });
  expect(journal.episodes.map((e) => e.period_kind)).toEqual(['day','week','month','custom','undated','day']);
  expect(journal.episodes[0]).toMatchObject({ id: day, rating: 7.5, synopsis: 'Blurb', storyline: 'First\n\nSecond' });
  expect(media.size).toBe(6);
  await optIn(destination, target);
  await as(destination, 'service_role');
  expect(await restore('preflight', journal)).toEqual({ phase: 'available', paths: [] });
  expect(await restore('begin', journal)).toEqual({ phase: 'uploading', paths: [] });
  await expect(restore('begin', journal)).rejects.toThrow(/already|active/i);
  await expect(restore('begin', journal, destination, alternate)).rejects.toThrow(/already|active/i);
  await expect(restore('commit', journal, destination, alternate)).rejects.toThrow(/receipt|run/i);
  await expect(restore('commit', { ...journal, settings: null })).rejects.toThrow(/match/i);
  await expect(restore('commit', journal, destination, run, target, 'a'.repeat(64))).rejects.toThrow(/match/i);
  await expect(restore('status', journal, destination, run, owner)).rejects.toThrow(/opt.in|owner/i);
  await expect(restore('commit', journal)).rejects.toThrow(/variants/i);
  await as(destination, 'authenticated', target);
  expect((await snapshot(destination)).journal.episodes).toEqual([]);
  await as(destination, 'postgres');
  const received = new Map();
  for (const { episodeId, photoId, variant, name } of backupMedia(journal)) {
    const path = `${target}/${episodeId}/${photoId}/${variant}.webp`;
    received.set(path, media.get(name));
    await destination.query('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, path]);
  }
  await as(destination, 'service_role');
  await expect(restore('preflight', journal)).rejects.toThrow(/empty/i);
  expect(await restore('commit', journal)).toEqual({ phase: 'committed', paths: [...received.keys()].sort() });
  expect(await restore('status', journal)).toEqual({ phase: 'committed', paths: [] });
  expect(await restore('verify', journal)).toEqual({ phase: 'committed', paths: [...received.keys()].sort() });
  await expect(restore('preflight', journal)).rejects.toThrow(/empty/i);
  await expect(restore('recover', journal)).rejects.toThrow(/phase|committed/i);
  await expect(restore('recovered', journal)).rejects.toThrow(/phase|committed/i);
  await expect(restore('commit', journal)).rejects.toThrow(/phase|committed/i);
  await as(destination, 'authenticated', target);
  const restored = await snapshot(destination);
  expect(restored.journal).toEqual(journal);
  expect(restored.revisions[day]).not.toBe((await snapshot(db)).revisions[day]);
  const roles = await destination.query('select id,position,state,is_cover from canon_episode_photos order by position');
  expect(coverPhoto(roles.rows.filter((r) => [p1,p2].includes(r.id))).id).toBe(p2);
  expect(coverPhoto(roles.rows.filter((r) => r.id === p3)).id).toBe(p3);
  expect(await createBackup(() => snapshot(destination), async (e,p,v) => received.get(`${target}/${e}/${p}/${v}.webp`), new AbortController().signal)).toEqual(zip);
});

it('rejects each occupied target category, including Trash and null settings, without altering existing rows', async () => {
  const occupied = [
    ['insert into canon_seasons(owner_id,name) values ($1,\'Existing\')', 'canon_seasons'],
    ['insert into canon_journal_settings(owner_id) values ($1)', 'canon_journal_settings'],
    ['insert into canon_episodes(owner_id,title,trashed_at) values ($1,\'Existing\',now())', 'canon_episodes'],
    ['insert into canon_episodes(owner_id,title) values ($1,\'Existing\')', 'canon_episodes'],
  ];
  for (const [insert, table] of occupied) {
    await as(db, 'postgres');
    await db.exec('begin; truncate canon_episode_photos, canon_episodes, canon_journal_settings, canon_seasons, storage.objects');
    try {
      await optIn(db, owner);
      await db.query(insert, [owner]);
      await db.exec('savepoint occupied');
      await as(db, 'service_role');
      await expect(restore('preflight', empty, db, spare, owner)).rejects.toThrow(/empty/i);
      await db.exec('rollback to occupied');
      await as(db, 'service_role');
      await expect(restore('begin', empty, db, spare, owner)).rejects.toThrow(/empty/i);
      await db.exec('rollback to occupied; reset role');
      expect((await db.query(`select count(*)::int as n from ${table}`)).rows[0].n).toBe(1);
      expect((await db.query(`select * from canon_internal.backup_restore_runs`)).rows).toEqual([]);
    } finally { await db.exec('rollback'); }
  }
});

it('fences off a delayed commit before giving recovery paths and never reuses a recovered owner', async () => {
  await as(db, 'postgres');
  await db.exec('begin; truncate canon_episode_photos, canon_episodes, canon_journal_settings, canon_seasons, storage.objects');
  try {
    await optIn(db, owner);
    const created_at = '2026-01-01T00:00:00.000001Z';
    const mediaJournal = { ...empty, episodes: [{ id: day, title: 'Recovery fixture', synopsis: null, storyline: null, season_id: null,
      created_at, rating: null, period_kind: 'undated', period_start: null, period_end: null,
      photos: [{ id: p1, position: 1, is_cover: false, created_at }] }] };
    const ownedPaths = ['display', 'thumbnail'].map((variant) => `${owner}/${day}/${p1}/${variant}.webp`);
    const invoke = (op, id = spare) => restore(op, mediaJournal, db, id, owner);
    // A savepoint lets the test inspect the state after expected SQL errors.
    async function refused(op, pattern, id) {
      await db.exec('savepoint refusal');
      await expect(invoke(op, id)).rejects.toThrow(pattern);
      await db.exec('rollback to refusal');
    }
    await as(db, 'service_role');
    await invoke('begin');
    await refused('recover', /receipt|run/i, alternate);
    await as(db, 'postgres');
    for (const path of [...ownedPaths, `${owner}/unknown.webp`]) await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, path]);
    await as(db, 'service_role');
    await refused('recover', /outside this fixture/i);
    expect(await invoke('status')).toEqual({ phase: 'uploading', paths: [] });
    await as(db, 'postgres');
    await db.query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, `${owner}/unknown.webp`]);
    await as(db, 'service_role');
    expect(await invoke('recover')).toEqual({ phase: 'recovering', paths: ownedPaths });
    await refused('commit', /phase|recovering/i);
    await refused('recovered', /empty/i);
    await as(db, 'postgres');
    await db.query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, ownedPaths[0]]);
    await as(db, 'service_role');
    expect(await invoke('recover')).toEqual({ phase: 'recovering', paths: ownedPaths.slice(1) });
    await as(db, 'postgres');
    await db.query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, ownedPaths[1]]);
    await as(db, 'service_role');
    await refused('begin', /already|active/i, alternate);
    expect(await invoke('recovered')).toEqual({ phase: 'recovered', paths: [] });
    expect(await invoke('recovered')).toEqual({ phase: 'recovered', paths: [] });
    await refused('commit', /phase|recovered/i);
    // Storage metadata from a delayed upload can appear after the run became terminal.
    await as(db, 'postgres');
    await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, ownedPaths[0]]);
    await as(db, 'service_role');
    await refused('recover', /receipt|run/i, alternate);
    await db.exec('savepoint refusal');
    await expect(restore('recover', mediaJournal, db, spare, owner, 'a'.repeat(64))).rejects.toThrow(/match/i);
    await db.exec('rollback to refusal');
    expect(await invoke('recover')).toEqual({ phase: 'recovered', paths: ownedPaths.slice(0, 1) });
    await refused('recovered', /empty/i);
    await refused('commit', /phase|recovered/i);
    await as(db, 'postgres');
    await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, `${target}/unrelated.webp`]);
    await as(db, 'service_role');
    await refused('recover', /outside this fixture/i);
    await as(db, 'postgres');
    // Fixture-only deletion simulates Storage API after the CLI byte check.
    await db.query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, `${target}/unrelated.webp`]);
    await db.query('delete from storage.objects where bucket_id=$1 and name=$2', [bucket, ownedPaths[0]]);
    await as(db, 'service_role');
    expect(await invoke('recover')).toEqual({ phase: 'recovered', paths: [] });
    expect(await invoke('recovered')).toEqual({ phase: 'recovered', paths: [] });
    await refused('begin', /already|used/i, alternate);
    await as(db, 'postgres');
    await db.query('delete from canon_internal.backup_restore_destination where owner_id=$1', [owner]);
    await optIn(db, sourceOther);
    await as(db, 'service_role');
    await refused('recover', /opt.in/i);
    await as(db, 'postgres');
    await db.query('delete from canon_internal.backup_restore_destination where owner_id=$1', [sourceOther]);
    await optIn(db, owner);
    await as(db, 'service_role');
    await refused('recover', /opt.in/i);
  } finally { await db.exec('rollback'); }
});
