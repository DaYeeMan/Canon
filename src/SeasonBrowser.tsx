import { useId, useRef, useState, type FormEvent } from 'react';
import { episodeHref, orderEpisodes, orderSeasons, rankEpisodes, ratingLabel } from './archive';
import type { Episode, JournalData, Season } from './episodes';
import { EpisodePhotos, PrivatePhoto } from './EpisodePhotos';
import { coverPhoto } from './photos';
import { periodLabel } from './periods';
import { ArchiveScrollStrip } from './ArchiveScrollStrip';
import { BackToArchive } from './BackToArchive';

export type SeasonAction = { kind: 'current'; id: string | null } | { kind: 'create'; name: string } |
  { kind: 'rename'; id: string; name: string } | { kind: 'delete'; id: string };

export function SeasonBrowser({ data, rows, season, browse, manageHref, trashHref, backupHref }: {
  data: JournalData; rows: Episode[]; season: Season | undefined; browse: (id: string | null) => void; manageHref: string; trashHref: string; backupHref?: string;
}) {
  const id = season?.id ?? null;
  const seasons = orderSeasons(data.seasons);
  const hasUnassigned = rows.some((row) => row.season_id === null && !row.trashed_at);
  const noSeasons = !seasons.length && !hasUnassigned;
  const episodes = rows.filter((row) => row.season_id === id && !row.trashed_at);
  const ordinal = season ? `S${seasons.findIndex((entry) => entry.id === season.id) + 1}` : 'Unassigned';
  return <>
    <h1 className="archive-sr">{season?.name ?? (noSeasons ? 'Episodes' : 'Unassigned')}</h1>
    {!noSeasons && <div className="season-navigation">
      <p className="archive-kicker">Season</p>
      <ArchiveScrollStrip className="season-strip" label="Browse season" scrollLabel="seasons">
        <div className="season-tabs">
          {seasons.map((entry, index) => <button key={entry.id} type="button" aria-label={entry.name}
            title={entry.name} aria-pressed={id === entry.id} onClick={() => browse(entry.id)}>S{index + 1}</button>)}
          {hasUnassigned && <button type="button" aria-pressed={id === null} onClick={() => browse(null)}>Unassigned</button>}
        </div>
      </ArchiveScrollStrip>
    </div>}
    {noSeasons ? <p>No seasons yet. Create a season in Manage seasons to organize your episodes.</p> :
      <SeasonEpisodes key={id ?? ''} rows={episodes} ordinal={ordinal} />}
    <footer className="archive-footer"><a href={manageHref}>Manage seasons</a><a href={trashHref}>Trash</a>{backupHref && <a href={backupHref}>Backup</a>}</footer>
  </>;
}

export function SeasonsSettings({ data, initialSeason, manage, pending, error, backHref }: {
  data: JournalData; initialSeason: Season | undefined; manage: (action: SeasonAction) => Promise<boolean>;
  pending: boolean; error: string; backHref: string;
}) {
  const [selected, setSelected] = useState(initialSeason?.id ?? '');
  const season = data.seasons.find(({ id }) => id === selected);
  const current = data.seasons.find(({ id }) => id === data.currentSeasonId);
  const isCurrent = !!season && season.id === current?.id;
  return <section className="season-settings">
    <BackToArchive href={backHref} />
    <h1>Manage seasons</h1>
    <p>Current season: {current?.name ?? 'None'}</p>
    {current && <button className="text-button" disabled={pending}
      onClick={() => void manage({ kind: 'current', id: null })}>Clear current season</button>}
    {error && <p role="alert">{error}</p>}
    <section className="season-tools" aria-labelledby="season-create-heading">
      <h2 id="season-create-heading">Create a season</h2>
      <SeasonForm label="New season name" button="Create season" pending={pending} submit={(name) => manage({ kind: 'create', name })} />
    </section>
    <section className="season-tools" aria-labelledby="season-edit-heading">
      <h2 id="season-edit-heading">Existing seasons</h2>
      {data.seasons.length === 0 ? <p>No named seasons yet.</p> : <label>Season to manage
        <select value={season?.id ?? ''} disabled={pending} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose a season</option>
          {data.seasons.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </label>}
      {season && <>
        {!isCurrent && <button className="text-button" disabled={pending}
          onClick={() => void manage({ kind: 'current', id: season.id })}>Make current season</button>}
        <SeasonManagement key={season.id} season={season} isCurrent={isCurrent} pending={pending} manage={manage}
          nonempty={data.episodes.some((row) => row.season_id === season.id)} />
      </>}
    </section>
  </section>;
}

function SeasonForm({ label, button, initial, submit, pending }: {
  label: string; button: string; initial?: string; submit: (name: string) => Promise<boolean>; pending: boolean;
}) {
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (!name) return;
    if (await submit(name) && initial === undefined) form.reset();
  }
  return <form onSubmit={(event) => void save(event)}>
    <label>{label}<input name="name" required pattern=".*\S.*" defaultValue={initial} /></label>
    <button type="submit" disabled={pending}>{button}</button>
  </form>;
}

function SeasonManagement({ season, isCurrent, pending, manage, nonempty }: {
  season: Season; isCurrent: boolean; pending: boolean; manage: (action: SeasonAction) => Promise<boolean>; nonempty: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  return <>
    <SeasonForm key={season.name} label="Season name" button="Rename season" initial={season.name} pending={pending}
      submit={(name) => manage({ kind: 'rename', id: season.id, name })} />
    {nonempty ? <p>Move or permanently remove its episodes (including Trash) before deleting this season.</p> : isCurrent ?
      <p>Choose a different current season, or clear it above, before deleting this season.</p> :
      confirm ? <div className="delete-confirm" role="group" aria-label="Confirm season deletion">
        <p>Permanently delete the empty season “{season.name}”?</p>
        <div className="episode-actions"><button onClick={() => setConfirm(false)}>Cancel</button>
          <button disabled={pending} onClick={() => { setConfirm(false); void manage({ kind: 'delete', id: season.id }); }}>Confirm season deletion</button></div>
      </div> : <button className="text-button" disabled={pending} onClick={() => setConfirm(true)}>Delete empty season</button>}
  </>;
}

function SeasonEpisodes({ rows, ordinal }: { rows: Episode[]; ordinal: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const ordered = orderEpisodes(rows);
  const ratings = rows.flatMap(({ rating }) => rating === null ? [] : [rating]);
  // Sum the saved tenths as integers so a mean like 7.45 displays as 7.5.
  const tenths = ratings.reduce((sum, rating) => sum + Math.round(rating * 10), 0);
  const average = ratings.length ? (Math.round(tenths / ratings.length) / 10).toFixed(1) : null;
  const heading = <div className="rating-heading">
    <h2 id="rating-heading">{ordinal} Episodes</h2>
    <span className="rating-summary">
      {average === null ? 'No ratings yet' : <>
        <span className="rating-star" aria-hidden="true">★</span><span>{`${average} Average`}</span>
      </>}
    </span>
  </div>;
  if (ordered.length === 0) return <section className="archive-chart" aria-labelledby="rating-heading">
    {heading}<p>No episodes yet.</p>
  </section>;
  const firstUndated = ordered.findIndex((row) => row.period_start === null);
  const datedCount = firstUndated === -1 ? ordered.length : firstUndated;
  const current = Math.max(0, ordered.findIndex((row) => row.id === selected));
  const preview = ordered[current];
  return <>
    <section className="archive-chart" aria-labelledby="rating-heading">
      {heading}
      <p className="archive-sr" id="rating-instructions">Select an episode to preview it. Scroll for more, or use the arrow keys in the chart.</p>
      <ArchiveScrollStrip className="rating-strip" label="Episode ratings chart" scrollLabel="episode ratings" describedBy="rating-instructions" snapSlots>
        <div className="rating-slots">
          {ordered.map((row, index) => <button key={row.id} type="button" className="rating-slot" tabIndex={index === current ? 0 : -1}
            ref={(node) => { buttons.current[index] = node; }} aria-pressed={index === current}
            aria-label={`Episode ${index + 1}: ${row.title}, ${ratingLabel(row.rating)}`}
            onClick={() => setSelected(row.id)} onKeyDown={(event) => {
              const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: ordered.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              const target = Math.min(ordered.length - 1, Math.max(0, next));
              setSelected(ordered[target].id);
              buttons.current[target]?.focus();
            }}>
            <span className="rating-track" aria-hidden="true">{row.rating === null ? <span className="rating-dash">—</span> :
              <span className="rating-bar" data-low={row.rating < 2 || undefined} style={{ height: `${row.rating * 10}%` }}><span>{row.rating}</span></span>}</span>
            <span className="rating-number" aria-hidden="true">E{index + 1}</span>
          </button>)}
        </div>
      </ArchiveScrollStrip>
    </section>
    <section className="archive-preview" aria-label="Episode preview" aria-live="polite">
      <EpisodePreviewCard row={preview} number={`Episode ${String(current + 1).padStart(2, '0')}`}
        context={periodLabel(preview)} linkLabel={`Open episode ${current + 1}: ${preview.title}`} />
    </section>
    <section className="archive-index" aria-labelledby="index-heading">
      <h2 id="index-heading">Episodes</h2>
      {datedCount > 0 && <EpisodeRows rows={ordered.slice(0, datedCount)} label="Dated episodes" />}
      {datedCount < ordered.length && <><h3>Undated</h3>
        <EpisodeRows rows={ordered.slice(datedCount)} label="Undated episodes" offset={datedCount} /></>}
    </section>
  </>;
}

function EpisodePreviewCard({ row, number, context, linkLabel }: { row: Episode; number: string; context: string; linkLabel: string }) {
  const description = useId();
  const synopsisId = `${description}-synopsis`;
  const ratingId = `${description}-rating`;
  return <a href={episodeHref(row)} aria-label={linkLabel} aria-describedby={[description, row.synopsis && synopsisId, ratingId].filter(Boolean).join(' ')} className="archive-preview-link">
    <Thumbnail row={row} />
    <div className="preview-copy">
      <p id={description} className="preview-meta"><span className="archive-kicker">{number}</span><span>{context}</span></p>
      <h2>{row.title}</h2>
      {row.synopsis && <p className="preview-synopsis" id={synopsisId}>{row.synopsis}</p>}
      <Rating rating={row.rating} id={ratingId} />
      <span className="preview-action" aria-hidden="true">Open episode →</span>
    </div>
  </a>;
}

function Rating({ rating, id }: { rating: number | null; id?: string }) {
  return <span id={id} className="episode-rating">
    {rating !== null && <span className="episode-rating-star" aria-hidden="true">★</span>}
    <span>{ratingLabel(rating)}</span>
  </span>;
}

function Thumbnail({ row }: { row: Episode }) {
  const cover = coverPhoto(row.photos);
  const placeholder = <svg viewBox="0 0 24 24" focusable="false"><path d="M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6" /></svg>;
  return <span className="archive-thumbnail" aria-hidden="true">{cover ? <PrivatePhoto key={cover.id} path={cover.thumbnail_path} alt="" fallback={placeholder} /> : placeholder}</span>;
}

function EpisodeRows({ rows, label, offset = 0 }: { rows: Episode[]; label: string; offset?: number }) {
  return <ol className="archive-rows" start={offset + 1} aria-label={label} role="list">
    {rows.map((row, index) => {
      const context = `archive-context-${row.id}`;
      const meta = row.period_start ? periodLabel(row) : '';
      return <li key={row.id}>
        <a href={episodeHref(row)} aria-label={row.title} aria-describedby={`${row.synopsis ? `${context}-synopsis ` : ''}${meta ? `${context}-meta ` : ''}${context}-rating`}>
          <span className="row-number" aria-hidden="true">{String(offset + index + 1).padStart(2, '0')}</span>
          <Thumbnail row={row} />
          <span className="row-copy"><strong>{row.title}</strong>
            {row.synopsis && <span className="row-synopsis" id={`${context}-synopsis`}>{row.synopsis}</span>}
            <Rating rating={row.rating} id={`${context}-rating`} />
          </span>
          <span className="row-meta" id={`${context}-meta`}>{meta}</span>
          <span className="row-chevron" aria-hidden="true">›</span>
        </a>
      </li>;
    })}
  </ol>;
}

const seasonName = (seasons: Season[], row: Episode) => seasons.find(({ id }) => id === row.season_id)?.name ?? 'Unassigned';

export function TopRated({ rows, seasons }: { rows: Episode[]; seasons: Season[] }) {
  const ranked = rankEpisodes(rows);
  return <section className="archive-ranking"><h1>Top-rated</h1>
    {ranked.length > 0 ? <ol className="archive-ranked-cards" aria-label="Ranked episodes" role="list">
      {ranked.map((row, index) => <li key={row.id} className="archive-preview">
        <EpisodePreviewCard row={row} number={`Rank ${String(index + 1).padStart(2, '0')}`} context={seasonName(seasons, row)} linkLabel={row.title} />
      </li>)}
    </ol> : <p>No rated episodes yet.</p>}
  </section>;
}

export function EpisodeDetail({ row, number, seasons, editHref, backHref }: {
  row: Episode | undefined; number: number | undefined; seasons: Season[]; editHref: string; backHref: string;
}) {
  const hasCover = !!coverPhoto(row?.photos);
  return <section className="archive-detail">
    <div className="detail-toolbar">
      <BackToArchive href={backHref} />
      {row && <a className="detail-edit" href={editHref}>Edit episode</a>}
    </div>
    {!row ? <h1>Episode not found.</h1> : <article className="detail-reading">
      <header className="detail-hero" data-has-cover={hasCover || undefined}>
        {hasCover && <div className="detail-cover"><Thumbnail row={row} /></div>}
        <div className="detail-intro">
          {number !== undefined && <p className="detail-number archive-kicker">Episode {String(number).padStart(2, '0')}</p>}
          <h1>{row.title}</h1>
          {row.synopsis && <p className="detail-synopsis">{row.synopsis}</p>}
        </div>
        <aside className="detail-facts" aria-label="Episode metadata">
          <h2 className="archive-kicker">Episode details</h2>
          <dl className="detail-meta">
            <div><dt>Season</dt><dd>{seasonName(seasons, row)}</dd></div>
            <div><dt>Period</dt><dd>{periodLabel(row)}</dd></div>
            <div><dt>Rating</dt><dd><Rating rating={row.rating} /></dd></div>
          </dl>
        </aside>
      </header>
      {row.storyline && <section className="detail-story" aria-labelledby="story-heading">
        <h2 className="archive-kicker" id="story-heading">Storyline</h2>
        <div className="detail-storyline">{row.storyline}</div>
      </section>}
      <EpisodePhotos photos={row.photos ?? []} episodeHref={episodeHref(row)} episodeTitle={row.title} gallery={false} />
    </article>}
  </section>;
}
