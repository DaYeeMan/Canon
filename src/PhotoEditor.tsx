import { useLayoutEffect, useRef, useState } from 'react';
import { PrivatePhoto } from './EpisodePhotos';
import { PHOTO_LIMIT, readyPhotos, type Photo, type PhotoChange } from './photos';
import type { QueuedPhoto } from './photoUploads';

function MoveArrow({ later }: { later?: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={later ? 'M3 8h10m-4-4 4 4-4 4' : 'M13 8H3m4-4L3 8l4 4'} />
  </svg>;
}

export function PhotoEditor({ photos, queue, disabled, select, unqueue, retry, change }: {
  photos: Photo[]; queue: QueuedPhoto[]; disabled: boolean;
  select: (files: File[]) => void; unqueue: (id: string) => void; retry: (job: QueuedPhoto) => void;
  change: (action: PhotoChange) => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const restoreRemove = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (confirm !== null) keepButton.current?.focus();
  }, [confirm]);
  const ordered = readyPhotos(photos);
  const selected = ordered.find(({ is_cover }) => is_cover);
  const occupied = new Set([...photos.filter(({ state }) => state !== 'removing').map(({ id }) => id), ...queue.map(({ id }) => id)]).size;
  function layout(order: Photo[], cover = selected?.id ?? null) {
    change({ operation: 'layout', gallery_order: order.map(({ id }) => id), cover });
  }
  function move(index: number, step: number) {
    const order = [...ordered];
    [order[index], order[index + step]] = [order[index + step], order[index]];
    layout(order);
  }
  function removal(photo: Photo, label: string) {
    return confirm === photo.id ? <div className="photo-editor-confirm" role="group" aria-label={`Confirm: ${label}`}>
      <button ref={keepButton} type="button" onClick={() => { restoreRemove.current = photo.id; setConfirm(null); }}>Keep photo</button>
      <button className="photo-editor-remove" type="button" disabled={disabled} onClick={() => { setConfirm(null); change({ operation: 'remove', photo: photo.id }); }}>
        Confirm {label.toLowerCase()}
      </button>
    </div> : <button className="photo-editor-remove" type="button" aria-label={label} disabled={disabled}
      ref={(node) => {
        if (node && restoreRemove.current === photo.id) { restoreRemove.current = null; node.focus(); }
      }} onClick={() => setConfirm(photo.id)}>{photo.state === 'ready' ? 'Remove' : label}</button>;
  }
  const interrupted = photos.filter(({ state, id }) => state === 'removing' || (state === 'pending' && !queue.some((job) => job.id === id)));
  return <section className="photo-editor" aria-labelledby="edit-photos">
    <header className="photo-editor-header">
      <div>
        <h2 id="edit-photos" className="archive-kicker">Photos</h2>
        <p className="photo-editor-count">{occupied} of {PHOTO_LIMIT} slots used</p>
      </div>
      <label className="photo-editor-upload">Add photos<input type="file" multiple accept="image/*" disabled={disabled || occupied >= PHOTO_LIMIT}
        onChange={(event) => { select(Array.from(event.target.files ?? [])); event.target.value = ''; }} /></label>
    </header>
    {ordered.length > 0 && <>
      <div className="photo-editor-cover">
        <h3>Saved photos</h3>
        <p className="label">{selected ? 'Selected cover' : 'Automatic cover: first photo'}. Gallery changes take effect immediately.</p>
        {selected && <button type="button" disabled={disabled} onClick={() => layout(ordered, null)}>Use automatic cover</button>}
      </div>
      <ol className="photo-editor-grid" aria-label="Saved photos" role="list">
        {ordered.map((photo, index) => {
          const isCover = (selected?.id ?? ordered[0]?.id) === photo.id;
          return <li key={photo.id} className="photo-editor-card">
            <div className="photo-editor-thumb"><PrivatePhoto path={photo.thumbnail_path} alt="" fallback={<span>Preview unavailable</span>} /></div>
            <div className="photo-editor-card-body">
              <p className="photo-editor-caption">Photo {index + 1}{isCover && ' · Cover'}</p>
              <div className="photo-editor-card-actions" role="group" aria-label={`Actions for photo ${index + 1}`}>
                <button className="photo-editor-move" type="button" aria-label={`Move photo ${index + 1} earlier`} disabled={disabled || index === 0} onClick={() => move(index, -1)}><MoveArrow /></button>
                <button className="photo-editor-move" type="button" aria-label={`Move photo ${index + 1} later`} disabled={disabled || index === ordered.length - 1} onClick={() => move(index, 1)}><MoveArrow later /></button>
                {!photo.is_cover && <button type="button" aria-label={`Set as cover: photo ${index + 1}`} disabled={disabled}
                  onClick={() => layout(ordered, photo.id)}><span className="photo-editor-cover-full">Set as cover</span><span className="photo-editor-cover-short">Cover</span></button>}
                {removal(photo, `Remove photo ${index + 1}`)}
              </div>
            </div>
          </li>;
        })}
      </ol>
    </>}
    {interrupted.length > 0 && <div className="photo-editor-activity">
      <h3>Unfinished photo changes</h3>
      <ul className="photo-editor-list" aria-label="Unfinished photo changes" role="list">
        {interrupted.map((photo, index) => <li key={photo.id}>
          {photo.state === 'removing' ? <button type="button" disabled={disabled} onClick={() => change({ operation: 'sweep', photo: photo.id })}>Finish removing photo {index + 1}</button> :
            <><p>An interrupted upload used a slot. Remove it before adding that file again.</p>{removal(photo, `Remove interrupted upload ${index + 1}`)}</>}
        </li>)}
      </ul>
    </div>}
    {queue.length > 0 && <div className="photo-editor-activity">
      <h3>Selected files</h3>
      <ul className="photo-editor-list" aria-label="Selected files" role="list">
        {queue.map((job, index) => <li key={job.id}>
          <p>{job.file.name}{job.failed ? ' — Upload failed' : ' — Waiting to upload'}</p>
          <div className="episode-actions">
            {job.failed && <button type="button" aria-label={`Retry upload ${index + 1}: ${job.file.name}`} disabled={disabled} onClick={() => retry(job)}>Retry upload</button>}
            <button type="button" aria-label={`Discard selected file ${index + 1}`} disabled={disabled} onClick={() => unqueue(job.id)}>Discard selected file</button>
          </div>
        </li>)}
      </ul>
    </div>}
  </section>;
}
