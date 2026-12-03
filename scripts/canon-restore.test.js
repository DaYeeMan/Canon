import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { it, expect } from 'vitest';
import { createBackup, readBackup } from '../src/backup.ts';
import { readStoredZip, storedZip } from '../src/backupZip.ts';
import { assertWebp } from '../src/backupWebp.ts';

const command = fileURLToPath(new URL('./canon-restore.mjs', import.meta.url));
const webp = Buffer.from('UklGRi4AAABXRUJQVlA4ICIAAAAwAQCdASoBAAEAAgA0JaAAA3AA/uP/f//hWv60P7ecnQAA', 'base64');
const id = '00000000-0000-4000-8000-000000000001';
const created_at = '2026-01-01T00:00:00.000001Z';
const episode = { id, title: 'Synthetic only', synopsis: null, storyline: null, season_id: null, created_at, rating: null,
  period_kind: 'undated', period_start: null, period_end: null, photos: [{ id, position: 1, is_cover: false, created_at }] };

it('decodes both variants offline and rejects either with a valid container but truncated image data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'canon-webp-'));
  try {
    const file = join(directory, 'test.zip');
    const zip = await createBackup(async () => ({ journal: { version: 1, seasons: [], settings: null, episodes: [episode] },
      revisions: { [id]: id } }), async () => webp, { throwIfAborted() {} });
    await writeFile(file, zip);
    expect(execFileSync(execPath, [command, 'validate', file], { encoding: 'utf8', env: {} })).toContain('2 variants');
    // Retain the header and declared first partition, but no pixel payload.
    const broken = Buffer.from(webp.subarray(0, 40));
    broken.writeUInt32LE(broken.length - 8, 4);
    broken.writeUInt32LE(broken.length - 20, 16);
    expect(() => assertWebp(broken, 384)).not.toThrow();
    for (const variant of ['display', 'thumbnail']) {
      const files = readStoredZip(zip);
      files.set(`photos/${id}/${variant}.webp`, broken);
      const damaged = storedZip(files);
      expect(() => readBackup(damaged)).not.toThrow();
      await writeFile(file, damaged);
      const result = spawnSync(execPath, [command, 'validate', file], { encoding: 'utf8', env: {} });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/could not decode.*WebP/i);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('refuses an unapproved project even when explicitly confirmed in the environment', () => {
  const wrong = 'abcdefghijklmnopqrst';
  const result = spawnSync(execPath, [command, 'restore', '/does-not-exist.zip', wrong, id, '/no-receipt.json'], {
    encoding: 'utf8', env: { CANON_CONFIRM_STAGING: wrong, CANON_STAGING_SERVICE_KEY: 'not-a-real-key' },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Only Canon staging woiydpfifrkxkgwikxbq is approved');
});

it('checks late-object bytes before issuing any Storage delete and reads back recovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'canon-late-'));
  try {
    const ref = 'woiydpfifrkxkgwikxbq';
    const runId = '00000000-0000-4000-8000-000000000002';
    const journal = { version: 1, seasons: [], settings: null, episodes: [episode] };
    const zip = await createBackup(async () => ({ journal, revisions: { [id]: id } }), async () => webp, { throwIfAborted() {} });
    const sha256 = createHash('sha256').update(zip).digest('hex');
    const file = join(directory, 'test.zip');
    const receipt = join(directory, 'receipt');
    const stub = join(directory, 'no-network.mjs');
    await writeFile(file, zip);
    await writeFile(receipt, JSON.stringify({ version: 2, ref, owner: id, sha256, runId }) + '\n', { mode: 0o600 });
    // Replace all fetch calls in the child. Unexpected calls fail locally and
    // no sockets or real credentials are used, even for the approved ref.
    await writeFile(stub, `
      import assert from 'node:assert/strict';
      import { Buffer } from 'node:buffer';
      const late = '${id}/${id}/${id}/display.webp';
      const bucket = '/storage/v1/object/canon-episode-photos';
      let removed = false;
      globalThis.fetch = async (input, options) => {
        const url = new URL(input);
        assert.equal(url.origin, 'https://${ref}.supabase.co');
        if (url.pathname === '/rest/v1/rpc/canon_backup_restore') {
          const { action, ...binding } = JSON.parse(options.body);
          assert.deepEqual(binding, ${JSON.stringify({ operation_id: runId, target_owner: id, archive_sha256: sha256, journal })});
          if (action === 'recovered') assert.equal(removed, true);
          else assert.ok(action === 'status' || action === 'recover');
          console.log(action);
          return Response.json({ phase: 'recovered', paths: action === 'recover' ? [late] : [] });
        }
        if (url.pathname === bucket && options.method === 'DELETE') {
          assert.deepEqual(JSON.parse(options.body), { prefixes: [late] });
          removed = true;
          console.log('DELETE exact path');
          return Response.json([]);
        }
        assert.equal(url.pathname, bucket + '/' + late);
        assert.equal(options.method, 'GET');
        console.log('GET exact path');
        const bytes = Buffer.from('${webp.toString('base64')}', 'base64');
        if (process.env.MISMATCH) bytes[bytes.length - 1] ^= 1;
        return new Response(bytes);
      };
    `);
    const invoke = (mismatch) => spawnSync(execPath, ['--import', stub, command, 'recover', file, ref, id, receipt], {
      encoding: 'utf8', env: { CANON_CONFIRM_STAGING: ref, CANON_STAGING_SERVICE_KEY: 'synthetic-not-a-real-key', ...(mismatch ? { MISMATCH: '1' } : {}) },
    });
    const refused = invoke(true);
    expect(refused.status, refused.stderr).toBe(1);
    expect(refused.stdout).toBe('status\nrecover\nGET exact path\n');
    expect(refused.stderr).toContain('did not match archive bytes');
    const drained = invoke(false);
    expect(drained.status, drained.stderr).toBe(0);
    expect(drained.stdout).toContain('status\nrecover\nGET exact path\nDELETE exact path\nrecovered\nRecovery verified');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
