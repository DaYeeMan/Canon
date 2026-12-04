import { useEffect } from 'react';

export type Notice = { message: string; warning?: boolean };

export function JournalNotice({ notice, onExpire }: { notice: Notice | null; onExpire: (notice: null) => void }) {
  useEffect(() => {
    if (!notice || notice.warning) return;
    const timer = window.setTimeout(() => onExpire(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, onExpire]);

  return <div className="journal-notice-region" role="status" aria-atomic="true">
    {notice && <p className="journal-notice" data-warning={notice.warning || undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {notice.warning ? <path d="M12 7v6m0 4h.01" /> : <path d="m6 12 4 4 8-8" />}
      </svg>
      <span>{notice.message}</span>
    </p>}
  </div>;
}
