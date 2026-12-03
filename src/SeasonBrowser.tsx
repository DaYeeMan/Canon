import { useRef, useState, type FormEvent } from 'react';
import { episodeHref, orderEpisodes, rankEpisodes, ratingLabel } from './archive';
import type { Episode, JournalData, Season } from './episodes';
import { periodLabel } from './periods';

export type SeasonAction = { kind: 'current'; id: string | null } | { kind: 'create'; name: string } |
  { kind: 'rename'; id: string; name: string } | { kind: 'delete'; id: string };

export function SeasonBrowser({ data, rows, season, browse, manage, pending, error }: {
  data: JournalData; rows: Episode[]; season: Season | undefined; browse: (id: string | null) => void;
  manage: (action: SeasonAction) => Promise<boolean>; pending: boolean; error: string;
}) {
  const id = season?.id ?? null;
  const episodes = rows.filter((row) => row.season_id === id);
  const isCurrent = id !== null && id === data.currentSeasonId;
  return <>
    <div className="archive-heading">
      <div><p className="archive-kicker">{isCurrent ? 'Current season' : 'Archive index'}</p>
        <h1>{season?.name ?? 'Unassigned'}</h1><p className="season-count">{episodes.length} {episodes.length === 1 ? 'episode' : 'episodes'}</p></div>
      <label>Browse season<select value={id ?? ''} onChange={(event) => browse(event.target.value || null)}>
        <option value="">Unassigned</option>
        {data.seasons.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
    </div>
    <div className="season-tools">
      {!isCurrent && (id !== null || data.currentSeasonId !== null) && <button className="text-button" disabled={pending}
        onClick={() => void manage({ kind: 'current', id })}>{id ? 'Make current season' : 'Clear current season'}</button>}
      <details><summary>Manage seasons</summary>
        <SeasonForm label="New season name" button="Create season" pending={pending} submit={(name) => manage({ kind: 'create', name })} />
        {season && <SeasonManagement key={season.id} season={season} isCurrent={isCurrent} pending={pending} manage={manage}
          nonempty={data.episodes.some((row) => row.season_id === season.id)} />}
      </details>
      {error && <p role="alert">{error}</p>}
    </div>
    <SeasonEpisodes key={id ?? ''} rows={episodes} />
  </>;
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
      <p>Choose a different current season, or clear it under Unassigned, before deleting this season.</p> :
      confirm ? <div className="delete-confirm" role="group" aria-label="Confirm season deletion">
        <p>Permanently delete the empty season “{season.name}”?</p>
        <div className="episode-actions"><button onClick={() => setConfirm(false)}>Cancel</button>
          <button disabled={pending} onClick={() => { setConfirm(false); void manage({ kind: 'delete', id: season.id }); }}>Confirm season deletion</button></div>
      </div> : <button className="text-button" disabled={pending} onClick={() => setConfirm(true)}>Delete empty season</button>}
  </>;
}

function SeasonEpisodes({ rows }: { rows: Episode[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const ordered = orderEpisodes(rows);
  if (ordered.length === 0) return <p>No episodes yet.</p>;
  const firstUndated = ordered.findIndex((row) => row.period_start === null);
  const datedCount = firstUndated === -1 ? ordered.length : firstUndated;
  const current = Math.max(0, ordered.findIndex((row) => row.id === selected));
  const preview = ordered[current];
  return <>
    <section className="archive-chart" aria-labelledby="rating-heading">
      <div className="rating-heading"><h2 id="rating-heading">Episode ratings</h2><span className="archive-kicker">Out of 10 · — Not rated</span></div>
      <p className="archive-sr" id="rating-instructions">Select an episode to preview it. Scroll for more, or use the arrow keys in the chart.</p>
      <div className="rating-scale">
        <div className="rating-axis" aria-hidden="true"><span>10</span><span>5</span><span>0</span></div>
        <div className="rating-strip" role="group" aria-label="Episode ratings chart" aria-describedby="rating-instructions">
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
            <span className="rating-bar" data-low={row.rating === 1 || undefined} style={{ height: `${row.rating * 10}%` }}><span>{row.rating}</span></span>}</span>
          <span className="rating-number" aria-hidden="true">E{index + 1}</span>
        </button>)}
          </div>
        </div>
      </div>
    </section>
    <section className="archive-preview" aria-label="Episode preview" aria-live="polite">
      <a href={episodeHref(preview)} aria-label={`Open episode ${current + 1}: ${preview.title}`} aria-describedby="preview-context" className="archive-preview-link">
        <Thumbnail />
        <div className="preview-copy">
          <p id="preview-context" className="preview-meta">
            <span className="archive-kicker">Episode {String(current + 1).padStart(2, '0')}</span>
            <span>{periodLabel(preview)}</span><span>{ratingLabel(preview.rating)}</span>
          </p>
          <h2>{preview.title}</h2>
          {preview.synopsis && <p className="preview-synopsis">{preview.synopsis}</p>}
          <span className="preview-action" aria-hidden="true">Open episode →</span>
        </div>
      </a>
    </section>
    <section className="archive-index" aria-labelledby="index-heading">
      <h2 id="index-heading">Episodes</h2>
      {datedCount > 0 && <EpisodeRows rows={ordered.slice(0, datedCount)} label="Dated episodes" />}
      {datedCount < ordered.length && <><h3>Undated</h3>
        <EpisodeRows rows={ordered.slice(datedCount)} label="Undated episodes" offset={datedCount} /></>}
    </section>
  </>;
}

function Thumbnail() {
  return <span className="archive-thumbnail" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">
    <path d="M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6" />
  </svg></span>;
}

function EpisodeRows({ rows, label, offset = 0, seasons }: { rows: Episode[]; label: string; offset?: number; seasons?: Season[] }) {
  return <ol className="archive-rows" start={offset + 1} aria-label={label} role="list">
    {rows.map((row, index) => {
      const context = `archive-context-${row.id}`;
      const meta = seasons ? `${ratingLabel(row.rating)} · ${seasonName(seasons, row)}` : row.period_start ? periodLabel(row) : '';
      return <li key={row.id}>
        <a href={episodeHref(row)} aria-label={row.title} aria-describedby={`${row.synopsis ? `${context}-synopsis ` : ''}${meta ? `${context}-meta` : ''}`.trim() || undefined}>
          <span className="row-number" aria-hidden="true">{String(offset + index + 1).padStart(2, '0')}</span>
          <Thumbnail />
          <span className="row-copy"><strong>{row.title}</strong>
            {row.synopsis && <span className="row-synopsis" id={`${context}-synopsis`}>{row.synopsis}</span>}</span>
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
  return <><p className="archive-kicker">Across the journal</p><h1>Top-rated</h1>
    {ranked.length > 0 ? <EpisodeRows label="Ranked episodes" rows={ranked} seasons={seasons} /> : <p>No rated episodes yet.</p>}
  </>;
}

export function EpisodeDetail({ row, seasons, editHref, backHref }: {
  row: Episode | undefined; seasons: Season[]; editHref: string; backHref: string;
}) {
  return <section className="archive-detail">
    <div className="detail-toolbar">
      <a href={backHref}><span aria-hidden="true">← </span>Back to archive</a>
      {row && <a className="detail-edit" href={editHref}>Edit episode</a>}
    </div>
    {!row ? <h1>Episode not found.</h1> : <article className="detail-reading">
      <header className="detail-intro">
        <p className="archive-kicker">Episode detail</p>
        <h1>{row.title}</h1>
        {row.synopsis && <p className="detail-synopsis">{row.synopsis}</p>}
      </header>
      <aside className="detail-facts" aria-label="Episode metadata">
        <h2 className="archive-kicker">Episode details</h2>
        <dl className="detail-meta">
          <div><dt>Season</dt><dd>{seasonName(seasons, row)}</dd></div>
          <div><dt>Period</dt><dd>{periodLabel(row)}</dd></div>
          <div><dt>Rating</dt><dd>{ratingLabel(row.rating)}</dd></div>
        </dl>
      </aside>
      {row.storyline && <section className="detail-story" aria-labelledby="story-heading">
        <h2 className="archive-kicker" id="story-heading">Storyline</h2>
        <div className="detail-storyline">{row.storyline}</div>
      </section>}
    </article>}
  </section>;
}
