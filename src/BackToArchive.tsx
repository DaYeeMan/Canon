export function BackToArchive({ href, onClick, label = 'Back to archive' }: { href: string; onClick?: () => void; label?: string }) {
  return <a className="archive-back archive-hover-underline" href={href} onClick={onClick}>
    <span className="archive-control-label"><span aria-hidden="true">←</span><span>{label}</span></span>
  </a>;
}
