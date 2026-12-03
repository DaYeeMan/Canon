#!/usr/bin/env node
/* global process, console, Buffer, setTimeout, clearTimeout */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

// Offline smoke of the production uploader, ZIP writer and restore decoder,
// using synthetic canvases rather than a service or a saved browser profile.
const [chromium] = process.argv.slice(2);
if (!chromium?.startsWith('/')) throw new Error('Pass the absolute path to the preinstalled Chromium binary.');
const html = `<!doctype html><meta charset="utf-8"><script type="module">
import { resizePhoto } from '/src/photoUploads.ts';
import { createBackup, readBackup } from '/src/backup.ts';
try {
  const files = new Map();
  const episodeId = '00000000-0000-4000-8000-000000000001';
  const photoIds = ['00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];
  const created_at = '2026-01-01T00:00:00.000001Z';
  for (const [i, photoId] of photoIds.entries()) {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 500;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#217560';
    ctx.fillRect(i ? 1000 : 0, 0, i ? 1000 : 2000, 500);
    const input = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const photos = await resizePhoto(new File([input], 'synthetic.png', { type: 'image/png' }));
    for (const [variant, edge] of [['display', 1920], ['thumbnail', 384]]) {
      const bitmap = await createImageBitmap(photos[variant]);
      if (bitmap.width !== edge || bitmap.height !== edge / 4) throw new Error('Unexpected variant dimensions');
      const pixel = document.createElement('canvas').getContext('2d');
      pixel.drawImage(bitmap, 0, 0);
      if (pixel.getImageData(0, 0, 1, 1).data[3] !== (i ? 0 : 255)) throw new Error('Opacity did not survive the canvas encoder');
      bitmap.close();
      files.set(photoId + '/' + variant, new Uint8Array(await photos[variant].arrayBuffer()));
    }
  }
  const episode = { id: episodeId, title: 'Synthetic canvas check', synopsis: null, storyline: null, season_id: null, created_at,
    rating: null, period_kind: 'undated', period_start: null, period_end: null,
    photos: photoIds.map((id, index) => ({ id, position: index + 1, is_cover: false, created_at })) };
  const zip = await createBackup(async () => ({ journal: { version: 1, seasons: [], settings: null, episodes: [episode] },
    revisions: { [episodeId]: episodeId } }), async (_episode, photo, variant) => files.get(photo + '/' + variant), new AbortController().signal);
  if (readBackup(zip).media.size !== 4) throw new Error('Expected four WebP variants');
  await fetch('/__canvas-result', { method: 'POST', body: zip });
} catch (error) {
  await fetch('/__canvas-result', { method: 'POST', headers: { 'X-Canvas-Failed': '1' }, body: String(error) });
}
</script>`;
const directory = await mkdtemp(join(tmpdir(), 'canon-g-canvas-'));
let browser, server, timer;
try {
  const { promise, resolve, reject } = Promise.withResolvers();
  server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, ws: false }, plugins: [{
    name: 'canon-canvas-smoke',
    configureServer(vite) {
      vite.middlewares.use('/__canvas-check', (_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end(html);
      });
      vite.middlewares.use('/__canvas-result', async (request, response) => {
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return; }
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of request) {
            size += chunk.length;
            if (size > 1024 * 1024) throw new Error('Unexpected canvas smoke archive size');
            chunks.push(chunk);
          }
          const data = Buffer.concat(chunks);
          response.end();
          if (request.headers['x-canvas-failed']) throw new Error(data.toString('utf8'));
          resolve(data);
        } catch (error) { response.end(); reject(error); }
      });
    },
  }] });
  await server.listen();
  const port = server.httpServer.address().port;
  browser = spawn(chromium, ['--headless', '--no-sandbox', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--no-first-run', `--user-data-dir=${join(directory, 'profile')}`, `http://127.0.0.1:${port}/__canvas-check`], { stdio: 'ignore' });
  browser.once('error', reject);
  browser.once('exit', (code) => reject(new Error(`Chromium exited before reporting the probe (${code})`)));
  timer = setTimeout(() => reject(new Error('Chromium canvas probe timed out')), 20_000);
  const zip = join(directory, 'canvas.zip');
  await writeFile(zip, await promise);
  console.log('Chromium canvas passed: opaque and transparent display (1920) and thumbnail (384).');
  console.log(execFileSync(process.execPath, ['scripts/canon-restore.mjs', 'validate', zip], { encoding: 'utf8', timeout: 10_000 }).trim());
} finally {
  clearTimeout(timer);
  if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
    const closed = new Promise((resolve) => browser.once('close', resolve));
    browser.kill('SIGKILL');
    await closed;
  }
  await server?.close();
  await rm(directory, { recursive: true, force: true });
}
