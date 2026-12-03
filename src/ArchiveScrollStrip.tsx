import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function ArchiveScrollStrip({ className, label, scrollLabel, describedBy, children }: {
  className: string; label: string; scrollLabel: string; describedBy?: string; children: ReactNode;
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
    const overflow = node.scrollWidth > frame.current.clientWidth;
    const left = overflow && node.scrollLeft > 0.5;
    const right = overflow && node.scrollWidth - node.clientWidth - node.scrollLeft > 0.5;
    if ((!left && document.activeElement === leftButton.current) || (!right && document.activeElement === rightButton.current)) {
      node.focus({ preventScroll: true });
    }
    setEdges((previous) => previous.overflow === overflow && previous.left === left && previous.right === right
      ? previous : { overflow, left, right });
  }, []);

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
    if (node) node.scrollBy({ left: direction * Math.max(44, node.clientWidth * 0.8) });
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
