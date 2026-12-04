import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { episodeHref, orderEpisodes } from './archive';
import type { Episode } from './episodes';
import { Chevron } from './PeriodPicker';
import { calendarDays, dateRange, periodFor, periodLabel, shiftCalendarDate, shiftCalendarMonth } from './periods';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayMoves: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const containsDate = (row: Episode, day: string) => !!(row.period_start && row.period_end && row.period_start <= day && day <= row.period_end);

function rangeShape(first: number, last: number) {
  const left = first % 7 * 100, right = (last % 7 + 1) * 100;
  const top = Math.floor(first / 7) * 100, bottom = (Math.floor(last / 7) + 1) * 100;
  if (bottom === top + 100) return `M${left} ${top}H${right}V${bottom}H${left}Z`;
  if (bottom === top + 200 && left >= right) {
    // A wrap with no shared columns has two distinct visible runs.
    return `M${left} ${top}H700V${top + 100}H${left}Z M0 ${bottom - 100}H${right}V${bottom}H0Z`;
  }
  return `M${left} ${top}H700V${bottom - 100}H${right}V${bottom}H0V${top + 100}H${left}Z`;
}

export function EpisodeSearch({ rows, onDismiss }: { rows: Episode[]; onDismiss: () => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const result = useRef<HTMLButtonElement | null>(null);
  const backdrop = useRef(false);
  const focusDate = useRef(false);
  const returnToResult = useRef(false);
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });
  const [cursor, setCursor] = useState('');
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [previewId, setPreviewId] = useState<string>();
  const episodes = rows.filter((row) => !row.trashed_at);
  const preview = episodes.find((row) => row.id === previewId);
  const term = query.trim().toLowerCase();
  const matches = orderEpisodes(episodes.filter((row) => row.title.toLowerCase().includes(term) && (!selected || containsDate(row, selected))));
  const period = periodFor('month', month, '');
  const days = calendarDays(month).map((day) => day?.startsWith(month) ? day : null);
  const rowCount = Math.ceil((days.lastIndexOf(period?.period_end ?? null) + 1) / 7);
  const visible = days.slice(0, rowCount * 7);
  const tabDay = visible.includes(cursor) ? cursor : `${month}-01`;
  const previous = shiftCalendarMonth(month, -1);
  const next = shiftCalendarMonth(month, 1);
  const counts = visible.map((day) => day ? episodes.filter((row) => containsDate(row, day)).length : 0);
  const spans = [...episodes].sort((a, b) => Number(b.period_kind === 'month') - Number(a.period_kind === 'month'));

  useLayoutEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    close.current?.focus({ preventScroll: true });
    return () => {
      if (node.open) node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (focusDate.current) {
      dialog.current?.querySelector<HTMLButtonElement>(`[data-date="${tabDay}"]`)?.focus();
      focusDate.current = false;
    }
    if (preview) previewTitle.current?.focus();
    if (!preview && returnToResult.current) {
      result.current?.focus();
      returnToResult.current = false;
    }
  }, [preview, tabDay]);

  function moveDate(event: KeyboardEvent, day: string, column: number) {
    const distance = event.key === 'Home' ? -column : event.key === 'End' ? 6 - column : dayMoves[event.key];
    if (distance === undefined) return;
    event.preventDefault();
    const target = shiftCalendarDate(day, distance);
    if (!target || target === day) return;
    focusDate.current = true;
    setCursor(target);
    setMonth(target.slice(0, 7));
  }

  return <dialog ref={dialog} className="period-dialog episode-search-dialog" aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); onDismiss(); }}
    onPointerDown={(event) => { backdrop.current = event.target === event.currentTarget; }}
    onClick={(event) => { if (backdrop.current && event.target === event.currentTarget) onDismiss(); }}>
    <div className="period-sheet">
      <header className="period-heading"><h2 id={id}>Find an episode</h2>
        <button ref={close} className="period-icon" type="button" aria-label="Close episode search" onClick={onDismiss}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.4"><path d="m3 3 8 8m0-8-8 8" /></svg>
        </button>
      </header>
      <div hidden={!!preview}>
        <label className="archive-sr" htmlFor={`${id}-query`}>Search episode titles</label>
        <input id={`${id}-query`} className="episode-search-input" type="search" placeholder="Search episode titles" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="period-month-nav">
          <button className="period-icon" type="button" aria-label="Previous month" disabled={!previous} onClick={() => previous && setMonth(previous)}><Chevron direction="left" /></button>
          <strong aria-live="polite">{period && periodLabel(period)}</strong>
          <button className="period-icon" type="button" aria-label="Next month" disabled={!next} onClick={() => next && setMonth(next)}><Chevron direction="right" /></button>
        </div>
        <div className="period-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        <div className="episode-search-calendar" role="group" aria-label="Choose a date">
          <svg className="episode-search-coverage" aria-hidden="true" viewBox={`0 0 700 ${rowCount * 100}`} preserveAspectRatio="none">
            {spans.map((row) => {
              const first = visible.findIndex((day) => day !== null && containsDate(row, day));
              if (first === -1) return null;
              const last = visible.reduce((end, day, index) => day && containsDate(row, day) ? index : end, first);
              return <path key={row.id} className={`coverage-${row.period_kind}`} d={rangeShape(first, last)} />;
            })}
          </svg>
          <div className="episode-search-days">{visible.map((day, index) => day === null ? <span key={index} /> :
            <button key={day} className={`period-day${day === selected ? ' is-selected' : ''}`} type="button" data-date={day}
              aria-label={`${dateRange(day, day)}, ${counts[index]} ${counts[index] === 1 ? 'episode' : 'episodes'}`}
              aria-pressed={day === selected} tabIndex={day === tabDay ? 0 : -1}
              onClick={() => { setCursor(day); setSelected(day); }} onKeyDown={(event) => moveDate(event, day, index % 7)}>{Number(day.slice(8))}</button>)}</div>
        </div>
        <p className="period-legend">Shading shows dates covered by episodes.</p>
        <div className="episode-search-summary"><p role="status">{selected && `${dateRange(selected, selected)} · `}{matches.length} {matches.length === 1 ? 'episode' : 'episodes'}</p>
          {selected && <button type="button" className="period-cancel" onClick={() => {
            setSelected(''); dialog.current?.querySelector<HTMLButtonElement>(`[data-date="${tabDay}"]`)?.focus();
          }}>Clear date</button>}</div>
        {matches.length === 0 ? <p>No episodes match. Try another date or title.</p> : <ul className="episode-search-results">
          {matches.map((row) => <li key={row.id}><button type="button" onClick={(event) => {
            result.current = event.currentTarget; setPreviewId(row.id);
          }}><strong>{row.title}</strong><span>{periodLabel(row)}</span></button></li>)}
        </ul>}
      </div>
      {preview && <div className="episode-search-preview">
        <button type="button" className="period-cancel" onClick={() => { returnToResult.current = true; setPreviewId(undefined); }}>Back to search</button>
        <h3 ref={previewTitle} tabIndex={-1}>{preview.title}</h3><p>{periodLabel(preview)}</p>
        {preview.synopsis && <p>{preview.synopsis}</p>}
        <a href={episodeHref(preview)} onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onDismiss();
        }}>Open episode</a>
      </div>}
    </div>
  </dialog>;
}
