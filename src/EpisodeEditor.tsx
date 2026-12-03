import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { EpisodeCreateConflict, matchesInitialSave, type Episode, type EpisodeFields, type EpisodeStore, type JournalData } from './episodes';
import { draftKey, episodeWasPurged, purgeKey, readEpisodeDraft, removeMatchingDraft, type DraftFields as Fields, type EpisodeDraft as Draft } from './episodeDrafts';
import { ratingLabel } from './archive';
import { coverageFor, dateRange, periodFor, periodKinds, periodLabel, type PeriodKind } from './periods';

const ratingHelp = 'Enter a rating from 1 to 10 with at most one decimal place (for example, 7.5), or leave it blank.';
const validRating = (value: string) => /^(?:[1-9](?:\.[0-9])?|10(?:\.0)?)?$/.test(value);

const periodNames = { undated: 'Undated', day: 'Day', week: 'Week (Monday–Sunday)', month: 'Month', custom: 'Custom range' };
function formFor(row?: Episode, defaultSeason?: string | null): Draft {
  const kind = row?.period_kind ?? 'undated';
  return { version: row?.version ?? null, fields: { kind, title: row?.title ?? '', synopsis: row?.synopsis ?? '',
    storyline: row?.storyline ?? '', season: row ? row.season_id ?? '' : defaultSeason ?? '', rating: row?.rating?.toString() ?? '', date: row?.period_start?.slice(0, kind === 'month' ? 7 : 10) ?? '',
    end: kind === 'custom' ? row?.period_end ?? '' : '' } };
}
function Copy({ fields, data }: { fields: Fields; data: JournalData }) {
  const period = periodFor(fields.kind, fields.date, fields.end);
  return <dl className="episode-copy">
    <dt>Title</dt><dd>{fields.title || '—'}</dd>
    <dt>Episode Synopsis</dt><dd>{fields.synopsis || '—'}</dd>
    <dt>Storyline</dt><dd>{fields.storyline || '—'}</dd>
    <dt>Season</dt><dd>{data.seasons.find(({ id }) => id === fields.season)?.name ?? 'Unassigned'}</dd>
    {fields.rating !== undefined && <><dt>Rating</dt><dd>{validRating(fields.rating.trim()) ? ratingLabel(fields.rating.trim() ? Number(fields.rating) : null) : fields.rating}</dd></>}
    <dt>Period</dt><dd>{period ? periodLabel(period) : `${periodNames[fields.kind]}: ${fields.date} ${fields.end}`}</dd>
  </dl>;
}

export function EpisodeEditor({ id, scope, data, store, refresh, purgedIds, onCurrent, onSaved, clearNotice }: {
  id: string | null; scope: string; data: JournalData; store: EpisodeStore; refresh: () => Promise<void>;
  purgedIds: ReadonlySet<string>; onCurrent: (row: Episode) => void;
  onSaved: (row: Episode, message: string, navigate: boolean, expectedVersion: string | null) => void; clearNotice: () => void;
}) {
  const key = draftKey(scope, id);
  const [initial] = useState(() => readEpisodeDraft(key));
  const [draft, setDraft] = useState(() => initial.draft ?? formFor(data.episodes.find((row) => row.id === id), id === null ? data.currentSeasonId : null));
  const [recovered, setRecovered] = useState(!!initial.draft);
  const [hasDraft, setHasDraft] = useState(!!initial.draft);
  const [localWarning, setLocalWarning] = useState<'changed' | 'unavailable' | null>(null);
  const [otherTabPurge, setOtherTabPurge] = useState<string | null>(null);
  const [showUnavailableDraft, setShowUnavailableDraft] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const raw = useRef(initial.raw);
  const locked = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const target = id ?? draft.episodeId;
  const current = data.episodes.find((row) => row.id === target);
  const purged = !!target && (purgedIds.has(target) || otherTabPurge === target || episodeWasPurged(scope, target));
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (target && (event.key === purgeKey(scope, target) || event.key === null) && episodeWasPurged(scope, target)) setOtherTabPurge(target);
      if (event.key === key || event.key === null) {
        try { if (localStorage.getItem(key) !== raw.current) setLocalWarning('changed'); }
        catch { setLocalWarning('unavailable'); }
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key, scope, target]);

  const { fields } = draft;
  // Derive the usable assignment without rewriting the recovered draft or its revision.
  const seasonId = data.seasons.find(({ id }) => id === fields.season)?.id ?? null;
  const missingSeason = !!fields.season && seasonId === null;
  const period = periodFor(fields.kind, fields.date, fields.end);
  const rating = fields.rating ?? current?.rating?.toString() ?? '';
  const ratingText = rating.trim();
  const ratingInvalid = !validRating(ratingText);
  const saveFields: EpisodeFields | null = period && fields.title.trim() && !ratingInvalid ? { ...period, title: fields.title.trim(),
    synopsis: fields.synopsis || null, storyline: fields.storyline || null, season_id: seasonId, rating: ratingText ? Number(ratingText) : null } : null;
  const changed = !!current && (draft.version !== null ? draft.version !== current.version
    : !!id || !saveFields || !matchesInitialSave(current, saveFields));
  const unavailable = !current && (id !== null || draft.version !== null || stale);
  const blocked = purged || unavailable || !!current?.trashed_at || changed || stale;
  const coverage = period && coverageFor(period, seasonId, target ?? null, data.episodes);

  function persist(next: Draft) {
    const withId = id === null && !next.episodeId ? { ...next, episodeId: crypto.randomUUID() } : next;
    setDraft(withId);
    setHasDraft(true);
    setShowUnavailableDraft(true);
    try {
      if ((target && episodeWasPurged(scope, target)) || localStorage.getItem(key) !== raw.current) {
        setLocalWarning('changed');
        return withId;
      }
      // Each write gets a distinct raw snapshot even if the actual text is unchanged.
      const text = JSON.stringify({ ...withId, writeId: crypto.randomUUID() });
      localStorage.setItem(key, text);
      raw.current = text;
      setLocalWarning(null);
    } catch { setLocalWarning('unavailable'); }
    return withId;
  }
  function discardDraft() {
    try {
      const removed = removeMatchingDraft(key, raw.current);
      if (removed) raw.current = null;
      setLocalWarning(removed ? null : 'changed');
    } catch { setError('Could not discard the draft from browser storage.'); return; }
    setDraft(formFor(id ? current : undefined, id === null ? data.currentSeasonId : null));
    setHasDraft(false);
    setRecovered(false);
    setStale(false);
    setError('');
    setConfirmDiscard(false);
    setShowUnavailableDraft(false);
    clearNotice();
  }
  function discardControl() {
    return hasDraft && (confirmDiscard ? <div role="group" aria-label="Confirm draft discard" className="episode-conflict">
      <p>Discard these unsaved changes, including any carried drafts? This does not change the saved episode.</p>
      <div className="episode-actions">
        <button type="button" disabled={busy} onClick={() => setConfirmDiscard(false)}>Keep draft</button>
        <button type="button" disabled={busy} onClick={discardDraft}>Confirm discard draft</button>
      </div>
    </div> : <button type="button" className="text-button" disabled={busy} onClick={() => setConfirmDiscard(true)}>Discard draft</button>);
  }
  function change<K extends keyof Fields>(field: K, value: Fields[K]) {
    setError('');
    clearNotice();
    persist({ ...draft, fields: { ...fields, [field]: value,
      ...(field === 'kind' && fields.kind !== value ? { date: '', end: '' } : {}) } });
  }
  function startFromNewer() {
    if (!current || current.trashed_at || !changed) return;
    persist({ ...formFor(current), episodeId: draft.episodeId, carry: [...(draft.carry ?? []), fields] });
    setStale(false);
    setError('');
  }
  async function refreshCopy() {
    try { await refresh(); }
    catch { setError('Could not load the newer copy. Your edits are still here; try refreshing the saved copy again.'); }
  }
  async function mutate(action: 'save' | 'trash') {
    if (locked.current || blocked || (target && episodeWasPurged(scope, target))) return;
    if (action === 'save' && !saveFields) {
      setError(!fields.title.trim() ? 'Enter a title.' : ratingInvalid ? ratingHelp : 'Choose a valid period. The end date cannot be before the start date.');
      return;
    }
    if (action === 'trash' && !current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    clearNotice();
    const submission = action === 'save' && !id && !draft.episodeId ? persist(draft) : draft;
    const expected = raw.current;
    try {
      const base = current && submission.version !== null ? current : { id: submission.episodeId!, version: null };
      const row = action === 'trash' ? await store.move(current!, true) : await store.save(saveFields!, base);
      // Reconcile the exact submitted storage snapshot even if navigation or
      // sign-out unmounted the editor while the request was in flight.
      if (row && action === 'save' && expected !== null) {
        try { removeMatchingDraft(key, expected); }
        catch { /* The server save still succeeded. A create retry has the same UUID. */ }
      }
      if (row) {
        onSaved(row, action === 'save' ? 'Saved.' : 'Moved to Trash.', active.current, action === 'trash' ? current!.version : base.version);
      } else if (active.current) {
        if (!current) { setError('Could not confirm the save. Your draft is still here.'); return; }
        setStale(true);
        setShowUnavailableDraft(true);
        await refreshCopy();
      }
    } catch (problem) {
      if (!active.current) return;
      if (problem instanceof EpisodeCreateConflict) {
        setStale(true);
        onCurrent(problem.episode);
      } else if (action === 'save' && seasonId && problem && typeof problem === 'object' && 'code' in problem && problem.code === '23503') {
        try {
          await refresh();
          if (active.current) setError('Could not save with the selected season. The journal was refreshed; review the selection before saving again. Your draft is still here.');
        } catch {
          if (active.current) setError('Could not save with the selected season or refresh the journal. Choose Unassigned or reopen the editor to refresh. Your draft is still here.');
        }
      } else setError('Could not complete the action. Your edits are still here.');
    } finally { locked.current = false; if (active.current) setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void mutate('save'); }

  if (purged) return <><h1>{id ? 'Edit episode' : 'New episode'}</h1><p>Episode not found.</p>
    {!id && <button type="button" onClick={discardDraft}>Start a new episode</button>}{error && <p role="alert">{error}</p>}</>;

  if ((unavailable && (!hasDraft || !showUnavailableDraft)) || (current?.trashed_at && !hasDraft && !stale)) {
    return <><h1>{id ? 'Edit episode' : 'New episode'}</h1><p>{current?.trashed_at ? 'This episode is in Trash.' : 'Episode not found.'}</p>
      {hasDraft && <><p>A draft is stored in this browser. It cannot be saved while the episode is unavailable.</p>
        <div className="episode-actions"><button type="button" onClick={() => setShowUnavailableDraft(true)}>View local draft</button>{discardControl()}</div></>}
      {error && <p role="alert">{error}</p>}
    </>;
  }
  return <>
    <h1>{id ? 'Edit episode' : 'New episode'}</h1>
    {recovered && <p className="label">Draft recovered from this browser.</p>}
    {localWarning === 'changed' && <p role="alert">The stored draft changed in another tab. This tab has not replaced it. Keep this page open until you save these edits.</p>}
    {localWarning === 'unavailable' && <p role="alert">Draft recovery is unavailable in this browser. Keep this page open until you save.</p>}
    {blocked && <section className="episode-conflict" aria-label="Saved copy">
      <p role="alert">{!current ? 'The saved episode is no longer available.' : current.trashed_at ? 'The episode is now in Trash.' : 'This episode changed elsewhere. Your draft has not overwritten it.'}</p>
      {current && <><h2>Newer saved copy</h2><Copy fields={formFor(current).fields} data={data} /></>}
      {current && !current.trashed_at && changed && <button disabled={busy} onClick={startFromNewer}>Start from newer copy</button>}
      {(!changed || !current || current.trashed_at) && <button disabled={busy} onClick={() => void refreshCopy()}>Refresh saved copy</button>}
    </section>}
    {draft.carry?.map((copy, index) => <details className="episode-conflict" key={index} open>
      <summary>Previous draft {index + 1} — copy over the changes you want</summary><Copy fields={copy} data={data} />
    </details>)}
    <form onSubmit={submit}>
      <fieldset className="episode-form" disabled={busy}>
        <div className="episode-writing">
          <label>Title<input required value={fields.title} onChange={(e) => change('title', e.target.value)} /></label>
          <label>Episode Synopsis<textarea rows={3} value={fields.synopsis} onChange={(e) => change('synopsis', e.target.value)} /></label>
          <label>Storyline<textarea rows={10} value={fields.storyline} onChange={(e) => change('storyline', e.target.value)} /></label>
        </div>
        <div className="episode-options">
          <label>Season<select value={seasonId ?? ''} aria-describedby={missingSeason ? 'episode-season-unavailable' : undefined}
            onChange={(e) => change('season', e.target.value)}><option value="">Unassigned</option>
            {data.seasons.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
          {missingSeason && <p id="episode-season-unavailable" className="label" role="status">
            The selected season is no longer available. Saving will leave this episode Unassigned unless you choose another season.
          </p>}
          <label>Period<select value={fields.kind} onChange={(e) => change('kind', e.target.value as PeriodKind)}>
            {periodKinds.map((kind) => <option value={kind} key={kind}>{periodNames[kind]}</option>)}</select></label>
          {fields.kind !== 'undated' && <label>{fields.kind === 'day' ? 'Day' : fields.kind === 'week' ? 'Day in week' : fields.kind === 'month' ? 'Month' : 'Start date'}
            <input type={fields.kind === 'month' ? 'month' : 'date'} placeholder={fields.kind === 'month' ? 'YYYY-MM' : undefined} required
              value={fields.date} onChange={(e) => change('date', e.target.value)} /></label>}
          {fields.kind === 'custom' && <label>End date<input type="date" required min={fields.date || undefined} value={fields.end} onChange={(e) => change('end', e.target.value)} /></label>}
          {period?.period_start && <p className="label">{periodLabel(period)}</p>}
          <div className="episode-rating-field">
            <label>Rating<input inputMode="decimal" value={rating} aria-describedby="episode-rating-help"
              aria-invalid={ratingInvalid || undefined} onChange={(event) => change('rating', event.target.value)} /></label>
            <p className="label" id="episode-rating-help">{ratingHelp}</p>
          </div>
          <div aria-live="polite">{!!coverage?.covered && <div className="period-coverage">
            <p>{coverage.covered === coverage.total ? 'Full' : 'Partial'} coverage: {coverage.covered} of {coverage.total} {coverage.total === 1 ? 'day' : 'days'}</p>
            <p>Covered dates: {coverage.dates.map(({ start, end }) => <mark key={start}>{dateRange(start, end)}</mark>)}</p>
            <p>Overlapping episodes:</p><ul>{coverage.titles.map((title, index) => <li key={`${title}:${index}`}>{title}</li>)}</ul>
          </div>}</div>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="episode-actions">
        <button type="submit" disabled={busy || blocked}>{busy ? 'Working…' : coverage?.covered ? 'Save anyway' : 'Save'}</button>
        {current && !blocked && <button className="text-button" type="button" disabled={busy} onClick={() => void mutate('trash')}>Move to Trash</button>}
      </div>
    </form>
    {discardControl()}
  </>;
}
