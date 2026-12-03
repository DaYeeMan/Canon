import { useState } from 'react';
import { PrivatePhoto } from './EpisodePhotos';
import { PHOTO_LIMIT, readyPhotos, type Photo, type PhotoChange } from './photos';
import type { QueuedPhoto } from './photoUploads';

export function PhotoEditor({ photos, queue, disabled, select, unqueue, retry, change }: {
  photos: Photo[]; queue: QueuedPhoto[]; disabled: boolean;
  select: (files: File[]) => void; unqueue: (id: string) => void; retry: (job: QueuedPhoto) => void;
  change: (action: PhotoChange) => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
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
    return confirm === photo.id ? <div className="episode-actions">
      <button type="button" onClick={() => setConfirm(null)}>Keep photo</button>
      <button type="button" disabled={disabled} onClick={() => { setConfirm(null); change({ operation: 'remove', photo: photo.id }); }}>
        Confirm {label.toLowerCase()}
      </button>
    </div> : <button type="button" disabled={disabled} onClick={() => setConfirm(photo.id)}>{label}</button>;
  }
  return <section aria-labelledby="edit-photos">
    <h2 id="edit-photos" className="archive-kicker">Photos</h2>
    <p id="photo-upload-help" className="label">{occupied} of {PHOTO_LIMIT} slots used. Canon stores resized WebP images, not originals. Selected files stay in this tab until saved.</p>
    <label>Add photos<input type="file" multiple accept="image/*" disabled={disabled || occupied >= PHOTO_LIMIT} aria-describedby="photo-upload-help"
      onChange={(event) => { select(Array.from(event.target.files ?? [])); event.target.value = ''; }} /></label>
    {ordered.length > 0 && <p className="label">{selected ? 'Selected cover' : 'Automatic cover: first photo'}. Gallery changes take effect immediately.</p>}
    {selected && <button type="button" disabled={disabled} onClick={() => layout(ordered, null)}>Use automatic cover</button>}
    <ol className="photo-editor-list" aria-label="Saved photos">
      {ordered.map((photo, index) => <li key={photo.id}>
        <PrivatePhoto path={photo.thumbnail_path} alt={`Photo ${index + 1}`} />
        <p>Photo {index + 1}{(selected?.id ?? ordered[0]?.id) === photo.id && ' · Cover'}</p>
        <div className="episode-actions">
          <button type="button" disabled={disabled || index === 0} onClick={() => move(index, -1)}>Move photo {index + 1} earlier</button>
          <button type="button" disabled={disabled || index === ordered.length - 1} onClick={() => move(index, 1)}>Move photo {index + 1} later</button>
          {!photo.is_cover && <button type="button" disabled={disabled} onClick={() => layout(ordered, photo.id)}>Set photo {index + 1} as cover</button>}
          {removal(photo, `Remove photo ${index + 1}`)}
        </div>
      </li>)}
      {photos.filter(({ state, id }) => state === 'removing' || (state === 'pending' && !queue.some((job) => job.id === id))).map((photo, index) => <li key={photo.id}>
        {photo.state === 'removing' ? <button type="button" disabled={disabled} onClick={() => change({ operation: 'sweep', photo: photo.id })}>Finish removing photo {index + 1}</button> :
          <><p>An interrupted upload used a slot. Remove it before adding that file again.</p>{removal(photo, `Remove interrupted upload ${index + 1}`)}</>}
      </li>)}
    </ol>
    {queue.length > 0 && <ul className="photo-editor-list" aria-label="Selected files">
      {queue.map((job, index) => <li key={job.id}>
        <p>{job.file.name}{job.failed ? ' — Upload failed' : ' — Waiting to upload'}</p>
        <div className="episode-actions">
          {job.failed && <button type="button" disabled={disabled} onClick={() => retry(job)}>Retry upload {index + 1}: {job.file.name}</button>}
          <button type="button" disabled={disabled} onClick={() => unqueue(job.id)}>Discard selected file {index + 1}</button>
        </div>
      </li>)}
    </ul>}
  </section>;
}
