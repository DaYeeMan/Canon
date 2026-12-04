import { useEffect, useMemo, useRef, useState } from 'react';
import { PhotoDeletionBlocked, SeasonInUse, type Episode, type EpisodeStore, type JournalData } from './episodes';
import { episodeHref, episodeRoot, orderEpisodes, seasonChoices } from './archive';
import { EpisodeDetail, SeasonBrowser, SeasonsSettings, TopRated, type SeasonAction } from './SeasonBrowser';
import { EpisodeEditor } from './EpisodeEditor';
import { EpisodeSearch } from './EpisodeSearch';
import { EpisodePhotos, PhotoStoreContext, SeasonPhotos } from './EpisodePhotos';
import { BackupView } from './BackupView';
import { BackToArchive } from './BackToArchive';
import { periodLabel } from './periods';
import { episodeWasPurged, reconcilePurgedDrafts } from './episodeDrafts';
import { JournalNotice, type Notice } from './JournalNotice';

const home = '#/';
const seasonsRoute = '#/seasons';
const trash = '#/trash';
const edit = '#/edit/';
const backupRoute = '#/backup';
const topRated = '#/top-rated';
const photosRoute = '#/photos';

export function EpisodeJournal({ store, scope, hash, signOut }: { store: EpisodeStore; scope: string; hash: string; signOut: () => Promise<void> }) {
  const [data, setData] = useState<JournalData | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [browsing, setBrowsing] = useState<string | null | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [seasonPending, setSeasonPending] = useState(false);
  const [seasonError, setSeasonError] = useState('');
  const seasonLocked = useRef(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const [confirm, setConfirm] = useState<Episode | null>(null);
  const [purgedIds, setPurgedIds] = useState<ReadonlySet<string>>(() => new Set());
  const inBackup = hash === backupRoute;
  // A grant belongs only to the store and scope that requested it. Abort on
  // changes and discard even a late response from a transport that ignores abort.
  const capability = useMemo(() => ({ store, scope }), [store, scope]);
  const [backupResult, setBackupResult] = useState<{ request: typeof capability; allowed: boolean }>();
  const backupCheck = store.backup && store.canBackup;
  const backupAllowed = !!backupCheck && backupResult?.request === capability && backupResult.allowed;
  const backupPending = !!backupCheck && backupResult?.request !== capability;
  useEffect(() => {
    if (!backupCheck) return;
    const task = new AbortController();
    async function check() {
      let allowed = false;
      try { allowed = (await capability.store.canBackup?.(task.signal)) === true; } catch { /* Fail closed. */ }
      if (!task.signal.aborted) setBackupResult({ request: capability, allowed });
    }
    void check();
    return () => task.abort();
  }, [backupCheck, capability]);

  useEffect(() => {
    if (inBackup) return;
    let active = true;
    void store.load().then((result) => { if (active) setData(result); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [inBackup, store]);

  useEffect(() => {
    setSearchOpen(false);
  }, [hash, scope]);

  async function refresh() {
    const result = await store.load();
    setData(result);
    setConfirm(null);
  }
  async function retry() {
    setFailed(false);
    try { await refresh(); } catch { setFailed(true); }
  }
  function apply(row: Episode, expectedVersion?: string | null) {
    if (episodeWasPurged(scope, row.id)) return;
    setData((previous) => {
      if (!previous) return previous;
      const cached = previous.episodes.find(({ id }) => id === row.id);
      // A late acknowledgement is not evidence that an already refreshed row
      // should be rolled back to the version in that acknowledgement.
      if (expectedVersion !== undefined && cached?.version !== row.version &&
        (cached ? cached.version !== expectedVersion : expectedVersion !== null)) return previous;
      return { ...previous, episodes: [...previous.episodes.filter(({ id }) => id !== row.id), row] };
    });
  }
  async function trashAction(row: Episode, purge: boolean) {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setNotice(null);
    setError('');
    setConfirm(null);
    try {
      if (purge) {
        if (!await store.purge(row)) { await staleTrash(); return; }
        const cleared = reconcilePurgedDrafts(scope, row.id);
        setPurgedIds((previous) => new Set([...previous, row.id]));
        setData((previous) => previous && { ...previous, episodes: previous.episodes.filter(({ id }) => id !== row.id) });
        if (!cleared) setError('The episode was deleted, but browser storage could not be fully cleared.');
      } else {
        const restored = await store.move(row, false);
        if (!restored) { await staleTrash(); return; }
        apply(restored, row.version);
      }
      setNotice({ message: purge ? 'Permanently deleted.' : 'Restored.' });
    } catch (problem) {
      if (purge) { try { await refresh(); } catch { /* Retry reloads the revision. */ } }
      setError(problem instanceof PhotoDeletionBlocked
        ? 'Permanent deletion has not finished. Retry to finish removing the photo files.'
        : 'Could not complete the action. Try again.');
    } finally { locked.current = false; setPending(false); }
  }
  async function staleTrash() {
    try { await refresh(); setError('The episode changed elsewhere. Trash was refreshed; review it before trying again.'); }
    catch { setError('The episode changed elsewhere, but Trash could not be refreshed. Reload before trying again.'); }
  }

  async function manageSeason(action: SeasonAction) {
    if (seasonLocked.current) return false;
    seasonLocked.current = true;
    setSeasonPending(true);
    setSeasonError('');
    setNotice(null);
    try {
      if (action.kind === 'delete') {
        if (!await store.deleteSeason(action.id)) throw new Error('Season not found');
        setData((previous) => previous && { ...previous, seasons: previous.seasons.filter(({ id }) => id !== action.id),
          currentSeasonId: previous.currentSeasonId === action.id ? null : previous.currentSeasonId });
        setNotice({ message: 'Season deleted.' });
      } else {
        const season = action.kind === 'create' ? await store.createSeason(action.name) : await store.renameSeason(action.id, action.name);
        if (!season) throw new Error('Season not found');
        setData((previous) => previous && { ...previous, seasons: action.kind === 'create' ? [...previous.seasons, season] :
          previous.seasons.map((entry) => entry.id === season.id ? season : entry) });
        setNotice({ message: action.kind === 'create' ? 'Season created.' : 'Season renamed.' });
      }
      return true;
    } catch (problem) {
      setSeasonError(problem instanceof SeasonInUse ? 'This season still contains episodes or could not be released. Reload before trying again.' :
        'Could not save the season change. Reload or try again.');
      return false;
    } finally { seasonLocked.current = false; setSeasonPending(false); }
  }

  const id = hash.startsWith(edit) ? hash.slice(edit.length) : null;
  const editing = hash === '#/new' || id !== null;
  const inTrash = hash === trash;
  const [detailId = null, detailSurface, extra] = hash.startsWith(episodeRoot) ? hash.slice(episodeRoot.length).split('/') : [];
  const gallery = detailSurface === 'photos' && extra === undefined;
  const ranking = hash === topRated;
  const inPhotos = hash === photosRoute;
  const managingSeasons = hash === seasonsRoute;
  const inHome = !editing && !inTrash && detailId === null && !ranking && !inPhotos && !managingSeasons && !inBackup;
  const rows = data?.episodes.filter((row) => !!row.trashed_at === inTrash && !purgedIds.has(row.id) && !episodeWasPurged(scope, row.id)) ?? [];
  const season = data ? seasonChoices(data.seasons, rows, data.currentSeasonId).resolve(browsing) : undefined;
  const detail = rows.find((row) => row.id === detailId && (detailSurface === undefined || gallery));
  const detailNumber = detail && orderEpisodes(rows.filter((row) => row.season_id === detail.season_id))
    .findIndex((row) => row.id === detail.id) + 1;
  return <PhotoStoreContext.Provider value={store.photos}><section className="episode-journal">
    <header className="journal-header">
      <span className="journal-brand"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v14" /></svg>Canon</span>
      <nav aria-label="Journal" className="journal-nav">
        <a href={home} aria-current={inHome ? 'page' : undefined} onClick={() => { setConfirm(null); setBrowsing(undefined); }}>Episodes</a>
        <a href={photosRoute} aria-current={inPhotos ? 'page' : undefined}>Photos</a>
        <a href={topRated} aria-current={ranking ? 'page' : undefined}>Top-rated</a>
        <a className="journal-new archive-hover-underline" href="#/new" aria-label="New episode" aria-current={hash === '#/new' ? 'page' : undefined} onClick={() => setConfirm(null)}>
          <span className="archive-control-label" aria-hidden="true"><span className="journal-new-icon">+</span><span className="journal-new-label">New episode</span></span>
        </a>
      </nav>
      <button className="journal-signout" onClick={() => void signOut()}>Sign out</button>
    </header>
    <JournalNotice notice={notice} onExpire={setNotice} />
    {inTrash && error && <p role="alert">{error}</p>}
    {!inBackup && !data && (failed ? <><p role="alert">Could not load the journal.</p><button onClick={retry}>Retry</button></> : <p role="status">Loading journal…</p>)}
    {inBackup && (backupAllowed && store.backup ? <BackupView backup={store.backup} /> :
      backupPending ? <p role="status">Checking backup access…</p> : <h1>Backup unavailable.</h1>)}
    {!inBackup && data && (editing ? <EpisodeEditor key={hash} id={id} scope={scope} data={data} store={store} refresh={refresh} purgedIds={purgedIds} onCurrent={apply}
      onSaved={(row, message, navigate, expectedVersion, warning) => {
        if (episodeWasPurged(scope, row.id)) return;
        apply(row, expectedVersion);
        if (message) setNotice({ message, warning });
        if (navigate && window.location.hash === hash) window.location.hash = id && !row.trashed_at ? episodeHref(row) : home;
      }}
      clearNotice={() => setNotice(null)} /> : inTrash ? <>
      <BackToArchive href={home} onClick={() => setConfirm(null)} />
      <h1>Trash</h1>
      {rows.length === 0 ? <p>Trash is empty.</p> : <ul className="episodes" aria-label="Trashed episodes">
        {rows.map((row) => <li key={row.id}>
          <strong>{row.title}</strong>
          <p className="label">{periodLabel(row)}{row.season_id && ` · ${data.seasons.find((season) => season.id === row.season_id)?.name ?? 'Season'}`}</p>
          <div className="episode-actions">
            {!row.photo_purge_started && <button disabled={pending} onClick={() => void trashAction(row, false)}>Restore</button>}
            {row.photo_purge_started && <span>Permanent deletion in progress.</span>}
            <button disabled={pending} onClick={() => { setError(''); setConfirm(row); }}>Delete permanently</button>
          </div>
          {confirm?.id === row.id && confirm.version === row.version && <div className="delete-confirm" role="group" aria-label={`Confirm deletion of ${row.title}`}>
            <p>Permanently delete “{row.title}”? This cannot be undone.</p>
            <div className="episode-actions"><button onClick={() => setConfirm(null)}>Cancel</button>
              <button disabled={pending} onClick={() => void trashAction(confirm, true)}>Confirm permanent deletion</button></div>
          </div>}
        </li>)}
      </ul>}
    </> : detailId !== null ?
      gallery && detail ? <EpisodePhotos key={hash} photos={detail.photos ?? []} episodeHref={episodeHref(detail)} episodeTitle={detail.title} gallery /> :
        <EpisodeDetail key={hash} row={detail} number={detailNumber} seasons={data.seasons} editHref={edit + detailId} backHref={home} /> :
      inPhotos ? <SeasonPhotos data={data} rows={rows} /> :
      ranking ? <TopRated rows={rows} seasons={data.seasons} /> :
      managingSeasons ? <SeasonsSettings data={data} initialSeason={season} manage={manageSeason} pending={seasonPending}
        error={seasonError} backHref={home} /> :
        <>
          <div className="archive-search-tools"><button className="archive-search-trigger" type="button" aria-haspopup="dialog"
            onClick={(event) => { event.currentTarget.focus(); setSearchOpen(true); }}>Search for episode</button></div>
          <SeasonBrowser data={data} rows={rows} season={season} browse={setBrowsing} manageHref={seasonsRoute} trashHref={trash} backupHref={backupAllowed ? backupRoute : undefined} />
          {searchOpen && <EpisodeSearch rows={rows} onDismiss={() => setSearchOpen(false)} />}
        </>)}
  </section></PhotoStoreContext.Provider>;
}
