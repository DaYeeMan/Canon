import type { EpisodeFields, Season } from './episodes';
import { periodFor, periodKinds, type PeriodKind } from './periods.ts';
import { assertWebp } from './backupWebp.ts';
import { equalBytes, MAX_FILES, MAX_WEBP, MAX_ZIP, readStoredZip, storedZip, textOf, utf8 } from './backupZip.ts';

export class BackupError extends Error {}

export type BackupPhoto = { id: string; position: number; is_cover: boolean; created_at: string };
export type BackupEpisode = EpisodeFields & { id: string; created_at: string; photos: BackupPhoto[] };
export type BackupManifest = { version: 1; seasons: Season[]; settings: { current_season_id: string | null } | null; episodes: BackupEpisode[] };
export type BackupSnapshot = { journal: unknown; revisions: Record<string, string> };
const variants = ['display', 'thumbnail'] as const;
const pathFor = (id: string, variant: typeof variants[number]) => `photos/${id}/${variant}.webp`;
const invalid = (field: string): never => { throw new Error(`Invalid Canon backup: ${field}.`); };
export const isUuid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
function shape(value: unknown, keys: string, field: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(field);
  const row = value as Record<string, unknown>;
  const expected = keys.split(' ');
  if (Object.keys(row).length !== expected.length || !expected.every((key) => Object.hasOwn(row, key))) return invalid(field);
  return row;
}
const array = (value: unknown, max: number, field: string): unknown[] => Array.isArray(value) && value.length <= max ? value : invalid(field);
function idOf(value: unknown, seen: Set<string>, field: string) {
  if (!isUuid(value) || seen.has(value)) return invalid(field);
  seen.add(value);
  return value;
}
const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const reference = (value: unknown, ids: Set<string>) => value === null || (isUuid(value) && ids.has(value)) ? value : invalid('season reference');
function stringOf(value: unknown, required: boolean, field: string): string {
  if (typeof value !== 'string' || (required && !/[^\t\n\v\f\r ]/.test(value)) || value.includes('\0') || !/^[^\uD800-\uDFFF]*$/u.test(value)) return invalid(field);
  return value;
}
const optional = (value: unknown, field: string) => value === null ? null : stringOf(value, false, field);
function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/.test(value) ||
      !periodFor('day', value.slice(0, 10), '') || !Number.isFinite(Date.parse(value))) return invalid('creation timestamp');
  return value;
}

export function validateManifest(value: unknown): BackupManifest {
  if (value && typeof value === 'object' && 'version' in value && value.version !== 1) throw new Error('Unsupported Canon backup version.');
  const root = shape(value, 'version seasons settings episodes', 'journal fields');
  if (root.version !== 1) return invalid('format version');
  let textBytes = 0;
  function count(text: string | null) { if (text !== null) textBytes += utf8(text).length; return text; }
  const seasonIds = new Set<string>(), ids = new Set<string>(), photoIds = new Set<string>();
  const seasons = array(root.seasons, 2000, 'season count').map((value) => {
    const s = shape(value, 'id name created_at', 'season fields');
    const name = stringOf(s.name, true, 'season name'); count(name);
    return { id: idOf(s.id, seasonIds, 'season ID'), name, created_at: timestamp(s.created_at) };
  }).sort(byId);
  const settings = root.settings === null ? null : { current_season_id: reference(shape(root.settings, 'current_season_id', 'settings fields').current_season_id, seasonIds) };
  const episodes = array(root.episodes, 2000, 'episode count').map((value) => {
    const e = shape(value, 'id title synopsis storyline season_id created_at rating period_kind period_start period_end photos', 'episode fields');
    const kind = e.period_kind as PeriodKind;
    const start = optional(e.period_start, 'period start'), finish = optional(e.period_end, 'period end');
    const period = periodKinds.includes(kind) && periodFor(kind, kind === 'month' ? start?.slice(0, 7) ?? '' : start ?? '', finish ?? '');
    if (!period || period.period_start !== start || period.period_end !== finish) return invalid('episode period');
    const rating = e.rating;
    if (rating !== null && (typeof rating !== 'number' || rating < 1 || rating > 10 || !Number.isInteger(rating * 10))) return invalid('episode rating');
    const slots = new Set<number>();
    let cover = false;
    const photos = array(e.photos, 8, 'gallery count').map((value) => {
      const p = shape(value, 'id position is_cover created_at', 'photo fields');
      const position = p.position;
      if (typeof position !== 'number' || !Number.isInteger(position) || position < 1 || position > 8 || slots.has(position)) return invalid('gallery position');
      slots.add(position);
      if (typeof p.is_cover !== 'boolean' || (p.is_cover && cover)) return invalid('selected cover');
      cover ||= p.is_cover;
      return { id: idOf(p.id, photoIds, 'photo ID'), position, is_cover: p.is_cover, created_at: timestamp(p.created_at) };
    }).sort((a, b) => a.position - b.position);
    const title = stringOf(e.title, true, 'title'); count(title);
    return { id: idOf(e.id, ids, 'episode ID'), title, synopsis: count(optional(e.synopsis, 'synopsis')),
      storyline: count(optional(e.storyline, 'storyline')), season_id: reference(e.season_id, seasonIds), created_at: timestamp(e.created_at), rating, ...period, photos };
  }).sort(byId);
  if (textBytes > 4 * 1024 * 1024) return invalid('journal text exceeds 4 MiB');
  if (2 + 2 * photoIds.size > MAX_FILES) return invalid('photo count');
  return { version: 1, seasons, settings, episodes };
}

export function* backupMedia(journal: BackupManifest) {
  for (const episode of journal.episodes) for (const photo of episode.photos) for (const variant of variants) {
    yield { episodeId: episode.id, photoId: photo.id, variant, name: pathFor(photo.id, variant) };
  }
}
const manifestBytes = (journal: BackupManifest) => utf8(JSON.stringify(journal, null, 2) + '\n');
function readable(journal: BackupManifest) {
  const names = new Map(journal.seasons.map(({ id, name }) => [id, name]));
  const current = journal.settings?.current_season_id;
  const sections = ['Canon journal\n\nTrash is not included. Older backups may contain entries deleted later.',
    `Current season: ${current ? names.get(current) : 'None'}\nSeasons:\n${journal.seasons.map((s) => `- ${s.name} (${s.id})`).join('\n')}`];
  for (const e of journal.episodes) {
    const ordered = [...e.photos].sort((a, b) => a.position - b.position);
    const selected = ordered.find((p) => p.is_cover) ?? ordered[0];
    sections.push([e.title, `Episode ID: ${e.id}`, `Season: ${e.season_id ?? 'Unassigned'}`,
      `Period: ${e.period_kind === 'undated' ? 'Undated' : `${e.period_kind}, ${e.period_start} to ${e.period_end} (inclusive)`}`,
      `Rating: ${e.rating ?? 'Not rated'}`, e.synopsis === null ? '' : `\nSynopsis\n${e.synopsis}`,
      e.storyline === null ? '' : `\nStoryline\n${e.storyline}`, ...ordered.map((p) => `Photo ${p.position}${p === selected ? ` (${p.is_cover ? 'selected' : 'automatic'} cover)` : ''}: ${pathFor(p.id, 'display')}, ${pathFor(p.id, 'thumbnail')}`),
    ].filter(Boolean).join('\n'));
  }
  return utf8(sections.join('\n\n----------------------------------------\n\n') + '\n');
}

export function readBackup(bytes: Uint8Array) {
  const files = readStoredZip(bytes);
  const manifest = files.get('journal.json'), text = files.get('Journal.txt');
  if (!manifest || !text) return invalid('missing journal.json or Journal.txt');
  let parsed: unknown;
  try { parsed = JSON.parse(textOf(manifest)); } catch { return invalid('journal.json is not valid UTF-8 JSON'); }
  const journal = validateManifest(parsed);
  if (!equalBytes(manifest, manifestBytes(journal)) || !equalBytes(text, readable(journal))) return invalid('noncanonical journal manifest or text');
  const media = new Map<string, Uint8Array>();
  for (const { name, variant } of backupMedia(journal)) {
    const data = files.get(name);
    if (!data) return invalid('missing photo variant');
    assertWebp(data, variant === 'display' ? 1920 : 384);
    media.set(name, data);
  }
  if (files.size !== media.size + 2) return invalid('unreferenced ZIP files');
  return { journal, media };
}

export async function createBackup(snapshot: (signal: AbortSignal) => Promise<BackupSnapshot>,
  download: (episodeId: string, photoId: string, variant: typeof variants[number], signal: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal) {
  const first = await snapshot(signal);
  signal.throwIfAborted();
  const journal = validateManifest(first.journal);
  const json = manifestBytes(journal), text = readable(journal);
  const files = new Map<string, Uint8Array>([['journal.json', json], ['Journal.txt', text]]);
  let total = json.length + text.length;
  for (const { episodeId, photoId, variant, name } of backupMedia(journal)) {
    signal.throwIfAborted();
    const data = await download(episodeId, photoId, variant, signal);
    total += data.length;
    if (data.length > MAX_WEBP || total > MAX_ZIP) throw new Error('Backup exceeds the Canon ZIP size limit.');
    assertWebp(data, variant === 'display' ? 1920 : 384);
    files.set(name, data);
  }
  signal.throwIfAborted();
  const last = await snapshot(signal);
  signal.throwIfAborted();
  if (!equalBytes(json, manifestBytes(validateManifest(last.journal))) ||
      journal.episodes.some(({ id }) => !isUuid(first.revisions[id]) || first.revisions[id] !== last.revisions[id])) {
    throw new BackupError('The journal changed during backup. No ZIP was downloaded. Try again.');
  }
  return storedZip(files);
}
