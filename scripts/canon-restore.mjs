#!/usr/bin/env node
/* global process, console, Buffer, AbortSignal */
import { constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { backupMedia, isUuid, readBackup } from '../src/backup.ts';
import { equalBytes, MAX_ZIP } from '../src/backupZip.ts';

const stagingRef = 'woiydpfifrkxkgwikxbq';
const decoderPolicy = fileURLToPath(new globalThis.URL('./canon-decoder/', import.meta.url));
const [action, file, ref, owner, receipt, ...extra] = process.argv.slice(2);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function boundedFile(path, cap) {
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fh.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > cap) throw new Error('Expected a nonempty bounded regular file.');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await fh.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('File size changed during read.');
    return bytes.subarray(0, offset);
  } finally { await fh.close(); }
}

async function decodeMedia(journal, media) {
  if (!media.size) return;
  // Never start a decoder without the checked-in delegate/coder policy.
  await boundedFile(`${decoderPolicy}policy.xml`, 4096);
  const deadline = Date.now() + 120_000;
  for (const { name, variant } of backupMedia(journal)) {
    const edge = variant === 'display' ? '1920' : '384';
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('WebP validation exceeded the archive-wide decode time limit.');
    const result = spawnSync('/usr/bin/convert', [
      '-regard-warnings', '-limit', 'thread', '1', '-limit', 'width', edge, '-limit', 'height', edge,
      '-limit', 'memory', '64MiB', '-limit', 'map', '0', '-limit', 'disk', '0', '-limit', 'time', '4',
      'WEBP:-', 'NULL:',
    ], {
      input: media.get(name), shell: false, timeout: Math.min(5_000, remaining), killSignal: 'SIGKILL', maxBuffer: 4096,
      env: { LANG: 'C', HOME: '/nonexistent', MAGICK_CONFIGURE_PATH: decoderPolicy },
    });
    if (result.error?.code === 'ENOENT') throw new Error('WebP decoder missing: install a vetted distro ImageMagick /usr/bin/convert with WebP support.');
    if (result.error || result.status !== 0) throw new Error(`Could not decode ${variant} WebP within the validation limits.`);
  }
}

async function withReceiptLock(work) {
  const path = `${receipt}.lock`;
  const handle = await open(path, 'wx', 0o600);
  try { return await work(); }
  finally { await handle.close(); await unlink(path); }
}

async function main() {
  if (!file || extra.length || !['validate', 'restore', 'finish', 'verify', 'recover'].includes(action) ||
      (action === 'validate' ? ref !== undefined : !receipt || !ref || !isUuid(owner))) {
    throw new Error('Usage: canon-restore.mjs validate ZIP | {restore,finish,verify,recover} ZIP STAGING_REF OWNER_UUID RECEIPT');
  }
  if (action !== 'validate' && (ref !== stagingRef || process.env.CANON_CONFIRM_STAGING !== stagingRef || !process.env.CANON_STAGING_SERVICE_KEY)) {
    throw new Error(`Only Canon staging ${stagingRef} is approved; explicitly confirm it and supply its server-side service key.`);
  }
  const bytes = await boundedFile(file, MAX_ZIP);
  const { journal, media } = readBackup(bytes);
  await decodeMedia(journal, media);
  const fingerprint = digest(bytes);
  if (action === 'validate') {
    console.log(`Valid Canon ZIP v1: ${journal.seasons.length} seasons, ${journal.episodes.length} episodes, ${media.size} variants decoded; SHA-256 ${fingerprint}`);
    return;
  }
  const tag = (runId) => JSON.stringify({ version: 2, ref, owner, sha256: fingerprint, runId }) + '\n';
  async function readReceipt() {
    const raw = (await boundedFile(receipt, 1024)).toString('utf8');
    let value;
    try { value = JSON.parse(raw); } catch { throw new Error('Invalid restore receipt.'); }
    if (!isUuid(value?.runId) || raw !== tag(value.runId)) throw new Error('Receipt does not match this ZIP, staging ref and owner.');
    return value.runId;
  }
  let runId, newReceipt = false;
  try { runId = await readReceipt(); }
  catch (error) {
    if (action !== 'restore' || error.code !== 'ENOENT') throw error;
    runId = randomUUID();
    newReceipt = true;
  }
  const client = createClient(`https://${stagingRef}.supabase.co`, process.env.CANON_STAGING_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => globalThis.fetch(input, { ...init, redirect: 'error', signal: init?.signal ?
      AbortSignal.any([init.signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000) }) },
  });
  const storage = client.storage.from('canon-episode-photos');
  const assets = new Map([...backupMedia(journal)].map(({ episodeId, photoId, variant, name }) =>
    [`${owner}/${episodeId}/${photoId}/${variant}.webp`, media.get(name)]));
  async function rpc(operation, phase) {
    const { data, error } = await client.rpc('canon_backup_restore', {
      action: operation, operation_id: runId, target_owner: owner, archive_sha256: fingerprint, journal,
    });
    const allowed = phase ? [phase] : ['uploading', 'recovering', 'committed', 'recovered'];
    if (error || !data || !allowed.includes(data.phase) || !Array.isArray(data.paths) ||
        new Set(data.paths).size !== data.paths.length || data.paths.some((path) => !assets.has(path))) {
      throw new Error(`Restore ${operation} refused or unconfirmed${error?.code && /^\w{5}$/.test(error.code) ? ` (${error.code})` : ''}. Keep the receipt; see docs/BACKUP.md.`);
    }
    return data;
  }
  async function checkMedia(paths) {
    for (const path of paths) {
      const { data, error } = await storage.download(path, {}, { cache: 'no-store' });
      const expected = assets.get(path);
      if (error || !data || data.size !== expected.length || !equalBytes(new Uint8Array(await data.arrayBuffer()), expected)) {
        throw new Error('Stored variant did not match archive bytes. No further changes attempted.');
      }
    }
  }
  async function verify() {
    await rpc('verify', 'committed');
    await checkMedia(assets.keys());
    console.log('Restore verified: journal metadata and both stored variants match the ZIP.');
  }
  if (action === 'restore') await rpc('preflight', 'available');
  await withReceiptLock(async () => {
    if (newReceipt) {
      const fh = await open(receipt, 'wx', 0o600);
      try { await fh.writeFile(tag(runId)); await fh.sync(); } finally { await fh.close(); }
      const directory = await open(dirname(receipt), constants.O_RDONLY | constants.O_DIRECTORY);
      try { await directory.sync(); } finally { await directory.close(); }
      console.log('Receipt persisted. Keep it and the unchanged ZIP until the run is verified.');
    } else if (await readReceipt() !== runId) throw new Error('Restore receipt changed.');
    if (action === 'restore') {
      // A replay cannot authorize more uploads, even when begin's reply was lost.
      await rpc('begin', 'uploading');
      for (const [path, payload] of assets) {
        const { error } = await storage.upload(path, payload, { contentType: 'image/webp', cacheControl: '0', upsert: false });
        if (error) throw new Error('A staging upload was not confirmed. Stop and follow receipt recovery instructions.');
      }
      await checkMedia(assets.keys());
      await rpc('commit', 'committed');
      await verify();
    } else if (action === 'finish') {
      const { phase } = await rpc('status');
      if (phase === 'uploading') {
        await checkMedia(assets.keys());
        await rpc('commit', 'committed');
      } else if (phase !== 'committed') throw new Error(`Cannot finish a run in phase ${phase}.`);
      await verify();
    } else if (action === 'verify') {
      await verify();
    } else {
      const { phase } = await rpc('status');
      // SQL either enters recovering durably or lists late objects for the
      // same terminal recovered run. A committed run is refused by SQL.
      const { paths } = await rpc('recover', phase === 'recovered' ? 'recovered' : 'recovering');
      await checkMedia(paths);
      for (const path of paths) {
        const { error } = await storage.remove([path]);
        if (error) throw new Error('Storage cleanup was not confirmed. Stop and recheck staging.');
      }
      await rpc('recovered', 'recovered');
      console.log('Recovery verified: journal and bucket are empty; this destination owner cannot be reused.');
    }
  });
}

main().catch((error) => { console.error(`Canon restore: ${error instanceof Error ? error.message : 'operation failed'}`); process.exitCode = 1; });
