import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { EpisodeCreateConflict, matchesInitialSave, type Episode, type EpisodeFields, type EpisodeStore, type JournalData } from './episodes';
import { draftKey, episodeWasPurged, purgeKey, readEpisodeDraft, removeMatchingDraft, type DraftFields as Fields, type EpisodeDraft as Draft } from './episodeDrafts';
import { PHOTO_LIMIT, type PhotoChange } from './photos';
import { PhotoWorkStopped, StalePhotos, uploadQueuedPhoto, type QueuedPhoto } from './photoUploads';
import { PhotoEditor } from './PhotoEditor';
import { episodeRoot, ratingLabel, seasonChoices } from './archive';
import { coverageFor, periodFor, periodLabel } from './periods';
import { Chevron, PeriodCoverage, PeriodPicker, type PeriodSelection } from './PeriodPicker';
import { BackToArchive } from './BackToArchive';

const ratingError = 'Use 1–10, with at most one decimal place.';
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
  purgedIds: ReadonlySet<string>; onCurrent: (row: Episode, expectedVersion?: string | null) => void;
  onSaved: (row: Episode, message: string | null, navigate: boolean, expectedVersion: string | null, warning?: boolean) => void;
  clearNotice: () => void;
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
  const [feedback, setFeedback] = useState<{ message: string; area: 'editor' | 'photos' }>({ message: '', area: 'editor' });
  const { message: error, area: errorArea } = feedback;
  const setError = (message: string, area: 'editor' | 'photos' = 'editor') => setFeedback({ message, area });
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodTrigger = useRef<HTMLButtonElement>(null);
  const returnPeriodFocus = useRef(false);
  useLayoutEffect(() => {
    if (periodOpen) return;
    // Only restore focus after a picker has requested dismissal.
    if (returnPeriodFocus.current) {
      returnPeriodFocus.current = false;
      periodTrigger.current?.focus({ preventScroll: true });
    }
  }, [periodOpen]);
  const [queue, setQueue] = useState<QueuedPhoto[]>([]);
  const [navigationWarning, setNavigationWarning] = useState(false);
  const pageEpoch = useRef(0);
  const raw = useRef(initial.raw);
  const locked = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const hasQueuedPhotos = queue.length > 0;
  useLayoutEffect(() => {
    if (!hasQueuedPhotos) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    function pageHide() {
      // A history-cache restore must not resume a batch from before the page left.
      pageEpoch.current++;
      setQueue([]);
    }
    function guardLink(event: MouseEvent) {
      if (!locked.current || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      if (!link || link.hash === window.location.hash || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      event.preventDefault();
      setNavigationWarning(true);
    }
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', pageHide);
    window.addEventListener('click', guardLink, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('click', guardLink, true);
    };
  }, [hasQueuedPhotos]);

  function photoWorkIsCurrent() {
    const hash = window.location.hash;
    const epoch = pageEpoch.current;
    return () => active.current && pageEpoch.current === epoch && window.location.hash === hash;
  }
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
  const choices = seasonChoices(data.seasons, data.episodes.filter((row) => !purgedIds.has(row.id) && !episodeWasPurged(scope, row.id)), data.currentSeasonId);
  const missingSeason = !!fields.season && !choices.named.some(({ id }) => id === fields.season);
  const selectedSeason = choices.resolve(fields.season && !missingSeason ? fields.season : null);
  const seasonId = selectedSeason?.id ?? null;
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
    setQueue([]);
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
    persist({ ...draft, fields: { ...fields, [field]: value } });
  }
  function closePeriod() {
    returnPeriodFocus.current = true;
    setPeriodOpen(false);
  }
  function applyPeriod(selection: PeriodSelection) {
    if (fields.kind !== selection.kind || fields.date !== selection.date || fields.end !== selection.end) {
      setError('');
      clearNotice();
      persist({ ...draft, fields: { ...fields, ...selection } });
    }
    closePeriod();
  }
  function startFromNewer() {
    if (!current || current.trashed_at || !changed) return;
    persist({ ...formFor(current), episodeId: draft.episodeId, carry: [...(draft.carry ?? []), fields] });
    setStale(false);
    setError('');
  }
  async function refreshCopy(area: 'editor' | 'photos' = 'editor') {
    try { await refresh(); }
    catch { setError('Could not load the newer copy. Your edits are still here; try refreshing the saved copy again.', area); }
  }
  async function photoConflict() {
    if (!active.current) return;
    setStale(true);
    setShowUnavailableDraft(true);
    await refreshCopy('photos');
  }
  function selectPhotos(files: File[]) {
    const occupied = new Set([...(current?.photos ?? []).filter(({ state }) => state !== 'removing').map(({ id }) => id), ...queue.map(({ id }) => id)]).size;
    const capacity = Math.max(0, PHOTO_LIMIT - occupied);
    setError(files.length > capacity ? 'Only eight photos fit in an episode. Extra files were not added.' : '', 'photos');
    setQueue([...queue, ...files.slice(0, capacity).map((file): QueuedPhoto => ({ file, id: crypto.randomUUID(), done: new Set() }))]);
  }
  function acknowledgePhoto(previous: Episode, next: Episode, updateTextDraft: boolean) {
    onCurrent(next, previous.version);
    if (!active.current) return;
    if (updateTextDraft && hasDraft) persist({ ...draft, version: next.version });
    else setDraft((value) => ({ ...value, version: next.version }));
  }
  async function uploadJobs(start: Episode, jobs: QueuedPhoto[], updateTextDraft: boolean, canContinue: () => boolean) {
    let row = start;
    let failed = false;
    for (const job of jobs) {
      try {
        row = await uploadQueuedPhoto(store.photos!, row, job, (next) => {
          acknowledgePhoto(row, next, updateTextDraft);
          row = next;
        }, () => canContinue() && !episodeWasPurged(scope, start.id));
        if (active.current) setQueue((remaining) => remaining.filter(({ id }) => id !== job.id));
      } catch (problem) {
        if (problem instanceof PhotoWorkStopped || !canContinue()) return { row, failed: true };
        failed = true;
        setQueue((remaining) => remaining.map((item) => item.id === job.id ? { ...item, failed: true } : item));
        if (problem instanceof StalePhotos) { await photoConflict(); break; }
      }
    }
    return { row, failed };
  }
  async function retryPhoto(job: QueuedPhoto) {
    if (!current || !store.photos || locked.current || blocked) return;
    locked.current = true;
    setBusy(true);
    setNavigationWarning(false);
    setError('');
    const canContinue = photoWorkIsCurrent();
    try {
      const { row, failed } = await uploadJobs(current, [job], true, canContinue);
      if (!active.current) return;
      if (failed) setError('The upload did not finish. Your saved text and other photos are unchanged.', 'photos');
      else onSaved(row, 'Photo uploaded.', false, row.version);
    } finally { locked.current = false; if (active.current) setBusy(false); }
  }
  async function editPhotos(action: PhotoChange) {
    const photos = store.photos;
    if (!current || !photos || locked.current || blocked) return;
    locked.current = true;
    setBusy(true);
    setNavigationWarning(false);
    setError('');
    clearNotice();
    let row = current;
    async function commit(operation: PhotoChange) {
      const result = await photos!.change(row, operation);
      if (!result) throw new StalePhotos();
      const next = { ...row, ...result };
      acknowledgePhoto(row, next, true);
      row = next;
    }
    try {
      if (action.operation !== 'sweep') await commit(action);
      if (active.current && (action.operation === 'remove' || action.operation === 'sweep')) {
        const photo = row.photos?.find(({ id }) => id === action.photo);
        if (!photo || photo.state !== 'removing') throw new StalePhotos();
        await photos.remove(photo);
        if (active.current) await commit({ operation: 'sweep', photo: photo.id });
      }
      if (active.current) onSaved(row, 'Photos updated.', false, row.version);
    } catch (problem) {
      if (!active.current) return;
      if (problem instanceof StalePhotos) await photoConflict();
      else setError('Could not finish the photo change. Retry or reload the saved episode.', 'photos');
    } finally { locked.current = false; if (active.current) setBusy(false); }
  }
  function acceptSavedText(row: Episode, episodeId?: string) {
    setDraft({ ...formFor(row), episodeId });
    setHasDraft(false);
    setRecovered(false);
  }
  async function mutate(action: 'save' | 'trash') {
    if (locked.current || blocked || (target && episodeWasPurged(scope, target))) return;
    if (action === 'save' && !saveFields) {
      setError(!fields.title.trim() ? 'Enter a title.' : ratingInvalid ? ratingError : 'Choose a valid period. The end date cannot be before the start date.');
      return;
    }
    if (action === 'trash' && !current) return;
    locked.current = true;
    setBusy(true);
    setNavigationWarning(false);
    setError('');
    clearNotice();
    // Returning to the edited episode confirms a normal edit; new entries return to the archive.
    const saveNotice = id === null ? 'Saved.' : null;
    const submission = action === 'save' && !id && !draft.episodeId ? persist(draft) : draft;
    const expected = raw.current;
    const canContinue = photoWorkIsCurrent();
    try {
      const base = current && submission.version !== null ? current : { id: submission.episodeId!, version: null };
      const row = action === 'trash' ? await store.move(current!, true) : await store.save(saveFields!, base);
      // Reconcile the exact submitted storage snapshot even if navigation or
      // sign-out unmounted the editor while the request was in flight.
      if (row && action === 'save' && expected !== null) {
        try { if (removeMatchingDraft(key, expected)) raw.current = null; }
        catch { /* The server save still succeeded. A create retry has the same UUID. */ }
      }
      if (row && action === 'save' && store.photos && queue.length) {
        if (!canContinue()) {
          if (active.current) acceptSavedText(row, submission.episodeId);
          onSaved(row, 'Text saved. Photo uploads were interrupted.', false, base.version, true);
          return;
        }
        onCurrent(row, base.version);
        acceptSavedText(row, submission.episodeId);
        const { row: finished, failed } = await uploadJobs(row, queue.filter((job) => !job.failed), false, canContinue);
        if (!canContinue()) {
          onSaved(finished, 'Text saved. Photo uploads were interrupted.', false, finished.version, true);
        } else if (failed || queue.some((job) => job.failed)) {
          onSaved(finished, 'Text saved. Some photos did not upload.', false, finished.version, true);
        } else onSaved(finished, saveNotice, true, finished.version);
      } else if (row) {
        onSaved(row, action === 'save' ? saveNotice : 'Moved to Trash.', active.current, action === 'trash' ? current!.version : base.version);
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
    <div className={id ? 'episode-toolbar' : 'editor-heading'}>
      {id ? <><h1 className="archive-sr">Edit episode</h1>
        <BackToArchive href={current && !current.trashed_at ? episodeRoot + id : '#/'}
          label={current && !current.trashed_at ? 'Back to episode' : 'Back to archive'} /></> : <h1>New episode</h1>}
      <button className={`editor-save archive-hover-underline${id ? ' episode-toolbar-action' : ''}`} type="submit" form="episode-edit-form" disabled={busy || blocked}
        aria-describedby={error && errorArea === 'editor' ? 'editor-feedback' : undefined}>
        <span className="archive-control-label">{busy ? 'Working…' : coverage?.covered ? 'Save anyway' : 'Save'}</span>
      </button>
    </div>
    <div id="editor-feedback" className="editor-feedback">{error && errorArea === 'editor' && <p role="alert">{error}</p>}</div>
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
    <form id="episode-edit-form" onSubmit={submit}>
      <fieldset className="episode-form" disabled={busy}>
        <div className="episode-writing">
          <label>Title<input required value={fields.title} onChange={(e) => change('title', e.target.value)} /></label>
          <label>Storyline<textarea className="writing-story" rows={6} value={fields.storyline} onChange={(e) => change('storyline', e.target.value)} /></label>
          <label className="writing-synopsis">Episode Synopsis<textarea rows={2} value={fields.synopsis} onChange={(e) => change('synopsis', e.target.value)} /></label>
        </div>
        <div className="episode-options">
          {choices.named.length || choices.unassigned ? <label>Season<select value={seasonId ?? ''} aria-describedby={missingSeason ? 'episode-season-unavailable' : undefined}
            onChange={(e) => change('season', e.target.value)}>
            {choices.unassigned && <option value="">Unassigned</option>}
            {choices.named.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label> :
            <p className="label">No seasons yet.</p>}
          {missingSeason && <p id="episode-season-unavailable" className="label" role="status">
            The selected season is no longer available. Saving will {selectedSeason ? `use ${selectedSeason.name}` : 'leave this episode Unassigned'} unless you choose another season.
          </p>}
          <button ref={periodTrigger} className="period-trigger" type="button" aria-haspopup="dialog" aria-expanded={periodOpen}
            aria-label={`Period: ${period ? periodLabel(period) : 'Choose a valid period'}`} onClick={() => setPeriodOpen(true)}>
            <span>Period</span><strong>{period ? periodLabel(period) : 'Choose a valid period'} <Chevron direction="down" /></strong>
          </button>
          <div className="episode-rating-field">
            <label>Rating<input inputMode="decimal" value={rating} aria-describedby={error === ratingError ? 'editor-feedback' : undefined}
              aria-invalid={ratingInvalid || undefined} onChange={(event) => change('rating', event.target.value)} /></label>
          </div>
          <div aria-live="polite">{coverage && <PeriodCoverage coverage={coverage} />}</div>
        </div>
        {store.photos && <PhotoEditor photos={current?.photos ?? []} queue={queue} disabled={busy || blocked} select={selectPhotos}
          unqueue={(id) => setQueue((items) => items.filter((job) => job.id !== id))} retry={(job) => void retryPhoto(job)} change={(action) => void editPhotos(action)} />}
      </fieldset>
      {error && errorArea === 'photos' && <div className="editor-feedback"><p role="alert">{error}</p></div>}
      {busy && navigationWarning && <p role="status">Wait for the photo save to finish before navigating.</p>}
      {current && !blocked && <button className="text-button" type="button" disabled={busy} onClick={() => void mutate('trash')}>Move to Trash</button>}
    </form>
    {discardControl()}
    {periodOpen && <PeriodPicker initial={fields} onDismiss={closePeriod} onApply={applyPeriod}
      coverageForRange={(range) => coverageFor(range, seasonId, target ?? null, data.episodes)} />}
  </>;
}
