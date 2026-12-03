import { periodKinds, type PeriodKind } from './periods';

export type DraftFields = { title: string; synopsis: string; storyline: string; season: string; rating?: string; kind: PeriodKind; date: string; end: string };
export type EpisodeDraft = { fields: DraftFields; version: string | null; episodeId?: string; carry?: DraftFields[] };
export const draftKey = (scope: string, id: string | null) => `canon:draft:${JSON.stringify([scope, id])}`;
export const purgeKey = (scope: string, id: string) => `canon:purged:${JSON.stringify([scope, id])}`;

function isFields(value: unknown): value is DraftFields {
  if (!value || typeof value !== 'object') return false;
  const { kind, rating } = value as DraftFields;
  return ['title', 'synopsis', 'storyline', 'season', 'date', 'end'].every(
    (key) => typeof (value as Record<string, unknown>)[key] === 'string') && periodKinds.includes(kind) &&
    (rating === undefined || typeof rating === 'string' && /^(?:[1-9]|10)?$/.test(rating));
}

export function readEpisodeDraft(key: string): { draft: EpisodeDraft | null; raw: string | null } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { draft: null, raw };
    try {
      const value = JSON.parse(raw);
      if (isFields(value?.fields) && (value.version === null || typeof value.version === 'string')) {
        // Earlier D drafts have no episodeId and can have a single carried copy.
        const episodeId = typeof value.episodeId === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value.episodeId) ? value.episodeId : undefined;
        const carry = Array.isArray(value.carry) ? value.carry.filter(isFields) : isFields(value.carry) ? [value.carry] : undefined;
        return { raw, draft: { fields: value.fields, version: value.version, episodeId, carry } };
      }
    } catch { /* A malformed draft is not shown. Its exact raw value is still our baseline. */ }
    return { draft: null, raw };
  } catch { return { draft: null, raw: null }; }
}

export function removeMatchingDraft(key: string, expected: string | null) {
  if (localStorage.getItem(key) !== expected) return false;
  if (expected !== null) localStorage.removeItem(key);
  return true;
}

export function episodeWasPurged(scope: string, id: string) {
  try { return localStorage.getItem(purgeKey(scope, id)) !== null; }
  catch { return false; }
}

// Only a positively confirmed permanent deletion may leave this marker.
// It contains no draft content and prevents a stale tab from offering recovery.
export function reconcilePurgedDrafts(scope: string, id: string) {
  let success = true;
  const marker = purgeKey(scope, id);
  let marked = false;
  try { localStorage.setItem(marker, '1'); marked = true; }
  catch { /* Clearing text may free space for the marker. */ }
  try { localStorage.removeItem(draftKey(scope, id)); }
  catch { success = false; }
  const key = draftKey(scope, null);
  const pending = readEpisodeDraft(key);
  if (pending.draft?.episodeId === id) {
    try { removeMatchingDraft(key, pending.raw); }
    catch { success = false; }
  }
  if (!marked) {
    try { localStorage.setItem(marker, '1'); }
    catch { success = false; }
  }
  return success;
}
