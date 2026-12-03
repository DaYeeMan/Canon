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

export function EpisodePhotos({ photos, episodeHref, gallery }: { photos: Photo[]; episodeHref: string; gallery: boolean }) {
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
    {gallery ? <><a className="archive-back" href={episodeHref}>← Back to episode</a><h1>Photo gallery</h1></> :
      <div className="photo-heading"><h2 className="archive-kicker">Photos</h2><a href={`${episodeHref}/photos`}>View all photos ({ordered.length})</a></div>}
    {!ordered.length && <p>No photos in this episode.</p>}
    <ol className={gallery ? 'photo-grid' : 'photo-strip'}>
      {(gallery ? ordered : ordered.slice(0, 4)).map((photo, i) => <li key={photo.id}>
        <button className="photo-tile" type="button" aria-label={`Open photo ${i + 1}`} onClick={(event) => {
          opener.current = event.currentTarget;
          setSelected(photo.id);
        }}><PrivatePhoto path={photo.thumbnail_path} alt="" fallback={<span aria-hidden="true">{i + 1}</span>} /></button>
      </li>)}
    </ol>
    {index >= 0 && <Viewer photo={ordered[index]} index={index} total={ordered.length} close={close}
      onStep={(step) => { const next = ordered[index + step]; if (next) setSelected(next.id); }} opener={opener.current} />}
  </section>;
}

function Viewer({ photo, index, total, close, onStep, opener }: {
  photo: Photo; index: number; total: number; close: () => void; onStep: (step: number) => void; opener: HTMLButtonElement | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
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
  return <dialog ref={dialog} aria-label="Photo viewer" className="photo-viewer" onCancel={(event) => { event.preventDefault(); close(); }}
    onKeyDown={(event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Escape') close();
      else onStep(event.key === 'ArrowRight' ? 1 : -1);
    }} onTouchStart={(event) => {
      const p = event.touches[0];
      touch.current = event.touches.length === 1 && p ? { x: p.clientX, y: p.clientY } : null;
    }} onTouchCancel={() => { touch.current = null; }} onTouchEnd={(event) => {
      const start = touch.current;
      touch.current = null;
      const end = event.changedTouches[0];
      if (!start || !end) return;
      const dx = end.clientX - start.x;
      if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(end.clientY - start.y) * 1.5) onStep(dx < 0 ? 1 : -1);
    }}>
    <header><p role="status">Photo {index + 1} of {total}</p><button ref={closeButton} type="button" onClick={close}>Close photo viewer</button></header>
    <div className="photo-viewer-image"><PrivatePhoto key={photo.id} alt={`Photo ${index + 1}`} path={photo.display_path}
      fallback={<p>Image not available yet.</p>} /></div>
    <footer><button type="button" disabled={index === 0} onClick={() => onStep(-1)}>Previous photo</button>
      <button type="button" disabled={index === total - 1} onClick={() => onStep(1)}>Next photo</button></footer>
  </dialog>;
}
