import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const edgeTolerance = 0.5;

function slotGeometry(viewport: HTMLDivElement) {
  const track = viewport.firstElementChild;
  const first = track?.firstElementChild;
  if (!track || !first) return;
  const trackRect = track.getBoundingClientRect();
  if (!trackRect.width) return;
  const firstLeft = first.getBoundingClientRect().left;
  return {
    width: trackRect.width,
    // Relative to the first slot, so every step preserves the existing leading inset.
    offsets: Array.from(track.children, (slot) => slot.getBoundingClientRect().left - firstLeft),
  };
}

export function ArchiveScrollStrip({ className, label, scrollLabel, describedBy, snapSlots = false, children }: {
  className: string; label: string; scrollLabel: string; describedBy?: string; snapSlots?: boolean; children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const leftButton = useRef<HTMLButtonElement>(null);
  const rightButton = useRef<HTMLButtonElement>(null);
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false });
  const measure = useCallback(() => {
    const node = viewport.current;
    if (!node || !frame.current) return;
    // Compare against the unguttered width so the chevrons cannot create overflow.
    const geometry = snapSlots ? slotGeometry(node) : undefined;
    const width = geometry?.width ?? node.scrollWidth;
    const overflow = width > frame.current.clientWidth + edgeTolerance;
    if (geometry) {
      const naturalEnd = width - node.clientWidth;
      const lastStop = geometry.offsets.find((offset) => offset >= naturalEnd);
      const tail = overflow && lastStop !== undefined ? `${lastStop - naturalEnd}px` : '';
      if (node.style.getPropertyValue('--strip-tail') !== tail) node.style.setProperty('--strip-tail', tail);
    }
    const left = overflow && node.scrollLeft > edgeTolerance;
    const right = overflow && node.scrollWidth - node.clientWidth - node.scrollLeft > edgeTolerance;
    if ((!left && document.activeElement === leftButton.current) || (!right && document.activeElement === rightButton.current)) {
      node.focus({ preventScroll: true });
    }
    setEdges((previous) => previous.overflow === overflow && previous.left === left && previous.right === right
      ? previous : { overflow, left, right });
  }, [snapSlots]);

  useLayoutEffect(() => {
    const outer = frame.current!;
    const node = viewport.current!;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(outer);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);
  useLayoutEffect(measure, [measure, children, edges.overflow]);

  function scroll(direction: number) {
    const node = viewport.current;
    if (!node) return;
    const distance = direction * Math.max(44, node.clientWidth * 0.8);
    const geometry = snapSlots ? slotGeometry(node) : undefined;
    const end = node.scrollWidth - node.clientWidth;
    const desired = node.scrollLeft + distance;
    const candidates = geometry?.offsets.filter((offset) => offset <= end + edgeTolerance &&
      (offset - node.scrollLeft) * direction > edgeTolerance) ?? [];
    const target = candidates.reduce<number | undefined>((closest, offset) =>
      closest === undefined || Math.abs(offset - desired) < Math.abs(closest - desired) ? offset : closest, undefined);
    node.scrollBy({ left: target === undefined ? distance : target - node.scrollLeft });
  }

  return <div ref={frame} className="archive-scroll" data-overflow={edges.overflow || undefined}>
    {edges.left && <button ref={leftButton} type="button" className="archive-scroll-arrow scroll-left"
      aria-label={`Scroll ${scrollLabel} left`} onClick={() => scroll(-1)}><span aria-hidden="true">‹</span></button>}
    <div ref={viewport} className={`archive-scroll-viewport ${className}`} role="group" aria-label={label}
      aria-describedby={describedBy} tabIndex={-1} onScroll={measure}>{children}</div>
    {edges.right && <button ref={rightButton} type="button" className="archive-scroll-arrow scroll-right"
      aria-label={`Scroll ${scrollLabel} right`} onClick={() => scroll(1)}><span aria-hidden="true">›</span></button>}
  </div>;
}
