import { useEffect, useRef, useState } from 'react';
import { PhotoDeletionBlocked, type Episode, type EpisodeStore, type JournalData } from './episodes';
import { EpisodeEditor } from './EpisodeEditor';
import { periodLabel } from './periods';
import { episodeWasPurged, reconcilePurgedDrafts } from './episodeDrafts';

const home = '#/';
const trash = '#/trash';
const edit = '#/edit/';

export function EpisodeJournal({ store, scope, hash }: { store: EpisodeStore; scope: string; hash: string }) {
  const [data, setData] = useState<JournalData | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const [confirm, setConfirm] = useState<Episode | null>(null);
  const [purgedIds, setPurgedIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let active = true;
    void store.load().then((result) => { if (active) setData(result); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [store]);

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
    setNotice('');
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
      setNotice(purge ? 'Permanently deleted.' : 'Restored.');
    } catch (problem) {
      setError(problem instanceof PhotoDeletionBlocked
        ? 'This episode has photos. Permanent deletion is blocked until the photos can be removed safely.'
        : 'Could not complete the action. Try again.');
    } finally { locked.current = false; setPending(false); }
  }
  async function staleTrash() {
    try { await refresh(); setError('The episode changed elsewhere. Trash was refreshed; review it before trying again.'); }
    catch { setError('The episode changed elsewhere, but Trash could not be refreshed. Reload before trying again.'); }
  }

  const id = hash.startsWith(edit) ? hash.slice(edit.length) : null;
  const editing = hash === '#/new' || id !== null;
  const inTrash = hash === trash;
  const rows = data?.episodes.filter((row) => !!row.trashed_at === inTrash && !purgedIds.has(row.id) && !episodeWasPurged(scope, row.id)) ?? [];
  return <section className="episode-journal">
    <nav aria-label="Journal" className="journal-nav">
      <a href={home} aria-current={!editing && !inTrash ? 'page' : undefined} onClick={() => setConfirm(null)}>Episodes</a>
      <a href="#/new" aria-current={hash === '#/new' ? 'page' : undefined} onClick={() => setConfirm(null)}>New episode</a>
      <a href={trash} aria-current={inTrash ? 'page' : undefined} onClick={() => setConfirm(null)}>Trash</a>
    </nav>
    {notice && <p role="status">{notice}</p>}
    {inTrash && error && <p role="alert">{error}</p>}
    {!data && (failed ? <><p role="alert">Could not load the journal.</p><button onClick={retry}>Retry</button></> : <p role="status">Loading journal…</p>)}
    {data && (editing ? <EpisodeEditor key={hash} id={id} scope={scope} data={data} store={store} refresh={refresh} purgedIds={purgedIds} onCurrent={apply}
      onSaved={(row, message, navigate, expectedVersion) => {
        if (episodeWasPurged(scope, row.id)) return;
        apply(row, expectedVersion);
        setNotice(message);
        if (navigate && window.location.hash === hash) window.location.hash = home;
      }}
      clearNotice={() => setNotice('')} /> : <>
      <h1>{inTrash ? 'Trash' : 'Episodes'}</h1>
      {rows.length === 0 ? <p>{inTrash ? 'Trash is empty.' : 'No episodes yet.'}</p> : <ul className="episodes" aria-label={inTrash ? 'Trashed episodes' : 'Episodes'}>
        {rows.map((row) => <li key={row.id}>
          {inTrash ? <strong>{row.title}</strong> : <a href={edit + row.id}>{row.title}</a>}
          <p className="label">{periodLabel(row)}{row.season_id && ` · ${data.seasons.find((season) => season.id === row.season_id)?.name ?? 'Season'}`}</p>
          {!inTrash && row.synopsis && <p>{row.synopsis}</p>}
          {inTrash && <div className="episode-actions">
            <button disabled={pending} onClick={() => void trashAction(row, false)}>Restore</button>
            <button disabled={pending} onClick={() => { setError(''); setConfirm(row); }}>Delete permanently</button>
          </div>}
          {inTrash && confirm?.id === row.id && confirm.version === row.version && <div className="delete-confirm" role="group" aria-label={`Confirm deletion of ${row.title}`}>
            <p>Permanently delete “{row.title}”? This cannot be undone.</p>
            <div className="episode-actions"><button onClick={() => setConfirm(null)}>Cancel</button>
              <button disabled={pending} onClick={() => void trashAction(confirm, true)}>Confirm permanent deletion</button></div>
          </div>}
        </li>)}
      </ul>}
    </>)}
  </section>;
}
