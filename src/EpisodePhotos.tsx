import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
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

export function EpisodePhotos({ photos, episodeHref, gallery, episodeTitle }: { photos: Photo[]; episodeHref: string; gallery: boolean; episodeTitle?: string }) {
  const ordered = readyPhotos(photos);
  const [selected, setSelected] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const index = ordered.findIndex(({ id }) => id === selected);
  function close() {
    setSelected(null);
    opener.current?.focus({ preventScroll: true });
  }
  if (!gallery && !ordered.length) return null;
  return <section className={`photo-section ${gallery ? 'photo-gallery' : 'detail-photos'}`} aria-label={gallery ? 'Episode photo gallery' : 'Photos'}>
    {gallery ? <><a className="archive-back" href={episodeHref}>← Back to episode</a>
      {episodeTitle && <p className="gallery-context archive-kicker">{episodeTitle}</p>}
      <h1>Photo gallery</h1>
      {!!ordered.length && <p className="gallery-count">{ordered.length} {ordered.length === 1 ? 'photo' : 'photos'}</p>}</> :
      <div className="photo-heading"><h2 className="archive-kicker">Photos</h2><a href={`${episodeHref}/photos`}>View all photos ({ordered.length})</a></div>}
    {!ordered.length && <p>No photos in this episode.</p>}
    <ol className={gallery ? 'photo-grid' : 'photo-strip'}>
      {(gallery ? ordered : ordered.slice(0, 4)).map((photo, i) => <li key={photo.id}>
        <button className="photo-tile" type="button" aria-label={`Open photo ${i + 1}`} onClick={(event) => {
          opener.current = event.currentTarget;
          setSelected(photo.id);
        }}><PrivatePhoto path={photo.thumbnail_path} alt="" fallback={<span aria-hidden="true">{i + 1}</span>} /></button>
        {gallery && <span className="gallery-photo-number" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>}
      </li>)}
    </ol>
    {index >= 0 && <Viewer photos={ordered} index={index} episodeTitle={episodeTitle} close={close}
      select={(next) => { if (ordered[next]) setSelected(ordered[next].id); }} opener={opener.current} />}
  </section>;
}

function Viewer({ photos, index, episodeTitle, close, select, opener }: {
  photos: Photo[]; index: number; episodeTitle?: string; close: () => void; select: (index: number) => void; opener: HTMLButtonElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const filmstrip = useRef<HTMLDivElement>(null);
  const photo = photos[index];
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
      <div><p className="photo-viewer-kicker">Episode photos</p>{episodeTitle && <h2>{episodeTitle}</h2>}</div>
      <button ref={closeButton} className="photo-viewer-icon" type="button" aria-label="Close photo viewer" onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    <div className="photo-viewer-layout">
      <div className="photo-viewer-image"><PrivatePhoto key={photo.id} alt={`Photo ${index + 1}`} path={photo.display_path}
        fallback={<p>Image not available yet.</p>} /></div>
      <button className="photo-viewer-icon photo-viewer-previous" type="button" aria-label="Previous photo" disabled={index === 0} onClick={() => select(index - 1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <p className="photo-viewer-count" role="status">Photo {index + 1} of {photos.length}</p>
      <button className="photo-viewer-icon photo-viewer-next" type="button" aria-label="Next photo" disabled={index === photos.length - 1} onClick={() => select(index + 1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>
      <div className="photo-viewer-filmstrip" ref={filmstrip}>
        <ol aria-label="Photo filmstrip">{photos.map((item, i) => <li key={item.id}>
          <button type="button" aria-label={`Go to photo ${i + 1}`} aria-current={i === index ? true : undefined} onClick={() => select(i)}>
            <PrivatePhoto path={item.thumbnail_path} alt="" fallback={<span aria-hidden="true">{i + 1}</span>} />
          </button>
        </li>)}</ol>
      </div>
    </div>
  </dialog>;
}
