import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { calendarDays, dateRange, periodFor, periodLabel, shiftCalendarDate, shiftCalendarMonth, type PeriodKind } from './periods';
import type { DraftFields } from './episodeDrafts';

export type PeriodSelection = Pick<DraftFields, 'kind' | 'date' | 'end'>;
type Coverage = ReturnType<typeof import('./periods').coverageFor>;
const modes = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom range']] as const;
const applyNames = { day: 'day', week: 'week', month: 'month', custom: 'range', undated: 'undated' };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayMoves: Record<string, number | undefined> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function thisMonth() {
  const today = new Date();
  return `${String(today.getFullYear()).padStart(4, '0')}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

export function PeriodCoverage({ coverage }: { coverage: Coverage }) {
  if (!coverage.covered) return null;
  return <div className="period-coverage">
    <p>{coverage.covered === coverage.total ? 'Full' : 'Partial'} coverage: {coverage.covered} of {coverage.total} {coverage.total === 1 ? 'day' : 'days'}</p>
    <p>Covered dates: {coverage.dates.map(({ start, end }) => <mark key={start}>{dateRange(start, end)}</mark>)}</p>
    <p>Overlapping episodes:</p><ul>{coverage.titles.map((title, index) => <li key={`${title}:${index}`}>{title}</li>)}</ul>
  </div>;
}

export function Chevron({ direction }: { direction: 'down' | 'left' | 'right' }) {
  const path = { down: 'm3 5 4 4 4-4', left: 'm9 3-4 4 4 4', right: 'm5 3 4 4-4 4' };
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d={path[direction]} /></svg>;
}

export function PeriodPicker({ initial, coverageForRange, onDismiss, onApply }: {
  initial: PeriodSelection;
  coverageForRange: (range: { period_start: string; period_end: string }) => Coverage;
  onDismiss: () => void; onApply: (selection: PeriodSelection) => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const initialFocus = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const nextFocus = useRef<string | null>(null);
  const [selection, setSelection] = useState<PeriodSelection>(() => initial.kind === 'undated' ? { kind: 'week', date: '', end: '' } : initial);
  const [month, setMonth] = useState(() => periodFor('month', initial.date.slice(0, 7), '') ? initial.date.slice(0, 7) : thisMonth());
  const [focusedDate, setFocusedDate] = useState(initial.date);
  const { kind, date, end } = selection;
  const period = periodFor(kind, date, end);
  const startOnly = kind === 'custom' && !end ? periodFor('day', date, '') : null;
  const selectedStart = (period ?? startOnly)?.period_start;
  const selectedEnd = (period ?? startOnly)?.period_end;
  const coverage = period?.period_start && period.period_end ? coverageForRange({ period_start: period.period_start, period_end: period.period_end }) : null;
  const monthPeriod = periodFor('month', month, '')!;
  const heading = periodLabel(monthPeriod);
  const days = calendarDays(month);
  const first = days.find((day) => day !== null)!;
  const last = days.filter((day) => day !== null).at(-1)!;
  const coveredDays = coverageForRange({ period_start: first, period_end: last }).dates;
  const canChooseDay = (day: string) => kind !== 'month' && !!periodFor(kind === 'week' ? 'week' : 'day', day, '');
  const tabDate = days.includes(focusedDate) && canChooseDay(focusedDate) ? focusedDate
    : days.find((day) => day?.startsWith(month) && canChooseDay(day));

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    initialFocus.current?.focus({ preventScroll: true });
    return () => { if (node.open) node.close(); };
  }, []);
  useLayoutEffect(() => {
    if (nextFocus.current) {
      dialog.current?.querySelector<HTMLButtonElement>(`[data-date="${nextFocus.current}"]`)?.focus();
      nextFocus.current = null;
    }
  });

  function setMode(mode: PeriodKind) {
    if (mode !== kind) setSelection({ kind: mode, date: '', end: '' });
  }
  function chooseDay(day: string) {
    if (kind === 'custom' && startOnly) {
      setSelection({ kind, date: day < date ? day : date, end: day < date ? date : day });
    } else setSelection({ kind, date: day, end: '' });
  }
  function enterDate(field: 'date' | 'end', value: string) {
    setSelection({ ...selection, [field]: value });
    const view = value.slice(0, 7);
    if (periodFor('month', view, '')) setMonth(view);
    if (periodFor('day', value, '')) setFocusedDate(value);
  }
  function moveDay(event: KeyboardEvent, day: string, column: number) {
    const distance = event.key === 'Home' ? -column : event.key === 'End' ? 6 - column : dayMoves[event.key];
    if (distance === undefined) return;
    event.preventDefault();
    const target = shiftCalendarDate(day, distance);
    if (!target || target === day || !canChooseDay(target)) return;
    nextFocus.current = target;
    setFocusedDate(target);
    if (!days.includes(target)) setMonth(target.slice(0, 7));
  }
  function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const tabbable = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, summary')]
      .filter((node) => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length);
    const edge = event.shiftKey ? tabbable[0] : tabbable.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? tabbable.at(-1) : tabbable[0])?.focus();
    }
  }

  const previous = shiftCalendarMonth(month, -1);
  const next = shiftCalendarMonth(month, 1);
  return <dialog ref={dialog} className="period-dialog" aria-modal="true" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onDismiss(); }} onKeyDown={trapTab}
    onPointerDown={(event) => { backdropPress.current = event.target === event.currentTarget; }}
    onClick={(event) => { if (backdropPress.current && event.target === event.currentTarget) onDismiss(); }}>
    <div className="period-sheet">
      <header className="period-heading">
        <h2 id={titleId}>Episode period</h2>
        <button className="period-icon" type="button" aria-label="Close period picker" onClick={onDismiss}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.4"><path d="m3 3 8 8m0-8-8 8" /></svg>
        </button>
      </header>
      <div className="period-modes" role="group" aria-label="Period type">
        {modes.map(([mode, name]) => <button key={mode} type="button" aria-pressed={kind === mode}
          ref={initial.kind === mode || (initial.kind === 'undated' && mode === 'week') ? initialFocus : undefined}
          onClick={() => setMode(mode)}>{name}</button>)}
      </div>
      {kind !== 'undated' && <>
        <div className="period-month-nav">
          <button className="period-icon" type="button" aria-label="Previous month" disabled={!previous} onClick={() => previous && setMonth(previous)}><Chevron direction="left" /></button>
          <strong aria-live="polite">{heading}</strong>
          <button className="period-icon" type="button" aria-label="Next month" disabled={!next} onClick={() => next && setMonth(next)}><Chevron direction="right" /></button>
        </div>
        {kind === 'month' && <button className="period-month-choice" type="button" aria-pressed={date === month}
          onClick={() => setSelection({ kind, date: month, end: '' })}>Select {heading}</button>}
        <div className="period-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        {weekdays.slice(0, 6).map((_, row) => {
          const week = days.slice(row * 7, row * 7 + 7);
          const weekSelected = kind === 'week' && !!selectedStart && week.includes(selectedStart);
          return <div className={`period-week${weekSelected ? ' is-selected' : ''}`} key={row}>
            {week.map((day, column) => {
              if (!day) return <span key={column} />;
              const selected = !!selectedStart && !!selectedEnd && day >= selectedStart && day <= selectedEnd;
              const covered = coveredDays.some(({ start, end }) => start <= day && day <= end);
              const label = `${dateRange(day, day)}${covered ? ', covered by an episode' : ''}`;
              const className = `period-day${day.startsWith(month) ? '' : ' is-other'}${selected && !weekSelected ? ' is-selected' : ''}${covered ? ' is-covered' : ''}`;
              return kind === 'month' ? <span className={className} key={column} aria-hidden="true">{Number(day.slice(8))}</span>
                : <button className={className} key={column} type="button" data-date={day} disabled={!canChooseDay(day)}
                    aria-label={label} aria-pressed={selected} tabIndex={day === tabDate ? 0 : -1}
                    onFocus={() => setFocusedDate(day)} onKeyDown={(event) => moveDay(event, day, column)} onClick={() => chooseDay(day)}>{Number(day.slice(8))}</button>;
            })}
          </div>;
        })}
      </>}
      <div className="period-legend">
        {kind !== 'undated' && <span><i aria-hidden="true" />Covered by an episode</span>}
        <button type="button" className="period-undated" aria-pressed={kind === 'undated'} onClick={() => setMode('undated')}>Undated</button>
      </div>
      {kind !== 'undated' && <details className="period-date-entry">
        <summary>Enter dates</summary>
        <div>
          <label>{kind === 'day' ? 'Day' : kind === 'week' ? 'Day in week' : kind === 'month' ? 'Month' : 'Start date'}
            <input type={kind === 'month' ? 'month' : 'date'} min={kind === 'month' ? '0001-01' : '0001-01-01'} max={kind === 'month' ? '9999-12' : '9999-12-31'} value={date} onChange={(event) => enterDate('date', event.target.value)} />
          </label>
          {kind === 'custom' && <label>End date<input type="date" min={date || '0001-01-01'} max="9999-12-31" value={end}
            aria-invalid={!!date && !!end && !period || undefined} onChange={(event) => enterDate('end', event.target.value)} /></label>}
        </div>
      </details>}
      <div className="period-bottom">
        <div className="period-summary" aria-live="polite">
          <strong>{period ? periodLabel(period) : startOnly ? periodLabel(startOnly) : 'Choose a period'}</strong>
          {!period && (date && (kind !== 'custom' || end) ? <p>{kind === 'custom' ? 'Choose valid dates. The end date cannot be before the start date.' : 'Choose a valid date.'}</p>
            : <p>{kind === 'custom' && date ? 'Choose an end date.' : `Choose ${kind === 'custom' ? 'a start date' : `a ${kind}`}.`}</p>)}
          {!!coverage?.covered && <><PeriodCoverage coverage={coverage} /><p>You can still apply and save.</p></>}
        </div>
        <div className="period-buttons">
          <button type="button" className="period-cancel" onClick={onDismiss}>Cancel</button>
          <button type="button" disabled={!period} onClick={() => {
            if (period) onApply({ kind, date: period.period_start?.slice(0, kind === 'month' ? 7 : 10) ?? '', end: kind === 'custom' ? period.period_end! : '' });
          }}>Apply {applyNames[kind]}</button>
        </div>
      </div>
    </div>
  </dialog>;
}
