import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { episodeHref as linkToEpisode, orderEpisodes, seasonChoices } from './archive';
import type { Episode, JournalData } from './episodes';
import { readyPhotos, type Photo, type PhotoStore } from './photos';

export const PhotoStoreContext = createContext<PhotoStore | undefined>(undefined);

export function PrivatePhoto({ path, alt, fallback = null }: { path: string; alt: string; fallback?: React.ReactNode }) {
  const store = useContext(PhotoStoreContext);
  const [loaded, setLoaded] = useState<{ path: string; store: PhotoStore; url: string }>();
  useEffect(() => {
    if (!store) return;
    const controller = new AbortController();
    let url: string | undefined;
    void store.download(path, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setLoaded({ path, store, url });
    }).catch(() => { /* Missing or denied media stays a placeholder. */ });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, store]);
  return loaded && loaded.path === path && loaded.store === store ? <img src={loaded.url} alt={alt} draggable={false} /> : fallback;
}

type PhotoEntry = { key: string; photo: Photo; source?: { href: string; title: string } };

function usePhonePhotoGrid() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 650px)');
    if (!media) return;
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}

function SeasonTileImage({ photo, fallback }: { photo: Photo; fallback: React.ReactNode }) {
  const tile = useRef<HTMLSpanElement>(null);
  const [nearViewport, setNearViewport] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (nearViewport || !tile.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNearViewport(true);
    }, { rootMargin: '160px' });
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, [nearViewport]);
  const thumbnail = <PrivatePhoto path={photo.thumbnail_path} alt="" fallback={fallback} />;
  return <span className="season-tile-image" ref={tile}>
    {nearViewport ? <PrivatePhoto path={photo.display_path} alt="" fallback={thumbnail} /> : thumbnail}
  </span>;
}

export function SeasonPhotos({ data, rows }: { data: JournalData; rows: Episode[] }) {
  const [selection, setSelection] = useState<string | null>();
  const phone = usePhonePhotoGrid();
  const choices = seasonChoices(data.seasons, rows, data.currentSeasonId);
  const seasonId = choices.resolve(selection)?.id ?? null;
  const hasSeason = choices.named.length > 0 || choices.unassigned;
  const entries = orderEpisodes(rows.filter((row) => !row.trashed_at && row.season_id === seasonId)).flatMap((row) =>
    readyPhotos(row.photos).map((photo) => ({ key: `${row.id}:${photo.id}`, photo, source: { href: linkToEpisode(row), title: row.title } })));
  return <section className="photo-section photo-gallery season-photos" aria-labelledby="season-photos-title">
    <h1 id="season-photos-title">Photos</h1>
    {hasSeason ? <label className="photo-season-select">Season
      <select aria-label="Photo season" value={seasonId ?? ''} onChange={(event) => setSelection(event.target.value || null)}>
        {choices.named.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        {choices.unassigned && <option value="">Unassigned</option>}
      </select>
    </label> : <p>No seasons yet.</p>}
    {entries.length ? <p className="gallery-count">{entries.length} {entries.length === 1 ? 'photo' : 'photos'}</p> :
      <p>{hasSeason ? 'No photos in this season.' : 'Photos will appear here when you add them to an episode.'}</p>}
    <PhotoCollection key={seasonId ?? ''} entries={entries} gallery label="Season photos" sharpTiles={phone} />
  </section>;
}

export function EpisodePhotos({ photos, episodeHref, gallery, episodeTitle }: { photos: Photo[]; episodeHref: string; gallery: boolean; episodeTitle?: string }) {
  const ordered = readyPhotos(photos);
  if (!gallery && !ordered.length) return null;
  return <section className={`photo-section ${gallery ? 'photo-gallery' : 'detail-photos'}`} aria-label={gallery ? 'Episode photo gallery' : 'Photos'}>
    {gallery ? <><a className="archive-back" href={episodeHref}>← Back to episode</a>
      {episodeTitle && <p className="gallery-context archive-kicker">{episodeTitle}</p>}
      <h1>Photo gallery</h1>
      {!!ordered.length && <p className="gallery-count">{ordered.length} {ordered.length === 1 ? 'photo' : 'photos'}</p>}</> :
      <div className="photo-heading"><h2 className="archive-kicker">Photos</h2></div>}
    {!ordered.length && <p>No photos in this episode.</p>}
    <PhotoCollection entries={ordered.map((photo) => ({ key: photo.id, photo }))} gallery={gallery} episodeTitle={episodeTitle} />
  </section>;
}

function PhotoCollection({ entries, gallery, episodeTitle, label, sharpTiles }: {
  entries: PhotoEntry[]; gallery: boolean; episodeTitle?: string; label?: string; sharpTiles?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const index = entries.findIndex((entry) => entry.key === selected);
  return <>
    <ol className={gallery ? 'photo-grid' : 'photo-strip'} aria-label={label} role="list">
      {(gallery ? entries : entries.slice(0, 4)).map(({ key, photo, source }, i) => <li key={key}>
        <button className="photo-tile" type="button" aria-label={`Open photo ${i + 1}${source ? ` from ${source.title}` : ''}`} onClick={(event) => {
          opener.current = event.currentTarget;
          setSelected(key);
        }}>{sharpTiles ? <SeasonTileImage photo={photo} fallback={<span aria-hidden="true">{i + 1}</span>} /> :
          <PrivatePhoto path={photo.thumbnail_path} alt="" fallback={<span aria-hidden="true">{i + 1}</span>} />}</button>
        {gallery && <span className="gallery-photo-number" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>}
        {source && <a className="gallery-source" href={source.href}>{source.title}</a>}
      </li>)}
    </ol>
    {index >= 0 && <Viewer entries={entries} index={index} episodeTitle={episodeTitle} close={() => setSelected(null)}
      select={(next) => { if (entries[next]) setSelected(entries[next].key); }} opener={opener.current} />}
  </>;
}

function Viewer({ entries, index, episodeTitle, close, select, opener }: {
  entries: PhotoEntry[]; index: number; episodeTitle?: string; close: () => void; select: (index: number) => void; opener: HTMLButtonElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const filmstrip = useRef<HTMLDivElement>(null);
  const { key, photo, source } = entries[index];
  const touch = useRef<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    if (typeof node.showModal === 'function') node.showModal();
    else node.setAttribute('open', '');
    closeButton.current?.focus();
    return () => {
      if (typeof node.close === 'function') node.close();
      else node.removeAttribute('open');
      opener?.focus({ preventScroll: true });
    };
  }, [opener]);
  useLayoutEffect(() => {
    const strip = filmstrip.current!;
    function revealSelected() {
      const selected = strip.querySelector('[aria-current="true"]');
      if (!selected) return;
      const viewport = strip.getBoundingClientRect();
      const tile = selected.getBoundingClientRect();
      if (tile.left < viewport.left) strip.scrollLeft += tile.left - viewport.left;
      else if (tile.right > viewport.right) strip.scrollLeft += tile.right - viewport.right;
    }
    revealSelected();
    window.addEventListener('resize', revealSelected);
    return () => window.removeEventListener('resize', revealSelected);
  }, [index]);
  return <dialog ref={dialog} aria-label="Photo viewer" className="photo-viewer" onCancel={(event) => { event.preventDefault(); close(); }}
    onKeyDown={(event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') { close(); return; }
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const thumbnails = Array.from(filmstrip.current?.querySelectorAll('button') ?? []);
      const focused = thumbnails.findIndex((button) => button === event.target);
      if (focused === -1) { select(index + step); return; }
      const next = focused + step;
      if (!thumbnails[next]) return;
      thumbnails[next].focus({ preventScroll: true });
      select(next);
    }} onTouchStart={(event) => {
      const p = event.touches[0];
      touch.current = event.touches.length === 1 && p && !filmstrip.current?.contains(event.target as Node) ? { x: p.clientX, y: p.clientY } : null;
    }} onTouchCancel={() => { touch.current = null; }} onTouchEnd={(event) => {
      const start = touch.current;
      touch.current = null;
      const end = event.changedTouches[0];
      if (!start || !end) return;
      const dx = end.clientX - start.x;
      if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(end.clientY - start.y) * 1.5) select(index + (dx < 0 ? 1 : -1));
    }}>
    <header className="photo-viewer-header">
      <div><p className="photo-viewer-kicker">Episode photos</p>{source ? <h2><a href={source.href}>{source.title}</a></h2> : episodeTitle && <h2>{episodeTitle}</h2>}</div>
      <button ref={closeButton} className="photo-viewer-icon" type="button" aria-label="Close photo viewer" onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    <div className="photo-viewer-layout">
      <div className="photo-viewer-image"><PrivatePhoto key={key} alt={`Photo ${index + 1}${source ? ` from ${source.title}` : ''}`} path={photo.display_path}
        fallback={<p>Image not available yet.</p>} /></div>
      <button className="photo-viewer-icon photo-viewer-previous" type="button" aria-label="Previous photo" disabled={index === 0} onClick={() => select(index - 1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <p className="photo-viewer-count" role="status">Photo {index + 1} of {entries.length}</p>
      <button className="photo-viewer-icon photo-viewer-next" type="button" aria-label="Next photo" disabled={index === entries.length - 1} onClick={() => select(index + 1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
      <div className="photo-viewer-filmstrip" ref={filmstrip}>
        <ol aria-label="Photo filmstrip">{entries.map(({ key, photo: item, source: origin }, i) => <li key={key}>
          <button type="button" aria-label={`Go to photo ${i + 1}${origin ? ` from ${origin.title}` : ''}`} aria-current={i === index ? true : undefined} onClick={() => select(i)}>
            <PrivatePhoto path={item.thumbnail_path} alt="" fallback={<span aria-hidden="true">{i + 1}</span>} />
          </button>
        </li>)}</ol>
      </div>
    </div>
  </dialog>;
}
