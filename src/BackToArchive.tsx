export function BackToArchive({ href, onClick }: { href: string; onClick?: () => void }) {
  return <a className="archive-back archive-hover-underline" href={href} onClick={onClick}>
    <span className="archive-control-label"><span aria-hidden="true">←</span><span>Back to archive</span></span>
  </a>;
}
