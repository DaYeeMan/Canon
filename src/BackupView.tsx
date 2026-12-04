import { useEffect, useRef, useState } from 'react';
import { BackupError } from './backup';
import { BackToArchive } from './BackToArchive';
import { JournalNotice, type Notice } from './JournalNotice';

export function BackupView({ backup }: { backup: (signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>> }) {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function download() {
    if (active.current) return;
    const task = new AbortController();
    active.current = task;
    setBusy(true);
    setError('');
    setNotice(null);
    try {
      const zip = await backup(task.signal);
      if (task.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `canon-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(link);
      try { link.click(); }
      finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      setNotice({ message: 'Backup sent to your browser for download.' });
    } catch (problem) {
      if (!task.signal.aborted) setError(problem instanceof BackupError ? problem.message : 'Could not create the backup. No ZIP was downloaded. Try again.');
    } finally {
      active.current = null;
      if (!task.signal.aborted) setBusy(false);
    }
  }

  return <section className="season-settings">
    <BackToArchive href="#/" />
    <h1>Journal backup</h1>
    <p>Download your saved entries, seasons, and both stored sizes of each gallery photo. Trash and unsaved drafts are not included.</p>
    <p>The ZIP is not encrypted. Keep it private; older backups may contain entries you delete later.</p>
    <button type="button" disabled={busy} onClick={() => void download()}>Download backup ZIP</button>
    {busy && <p role="status">Preparing backup…</p>}
    {error && <p role="alert">{error}</p>}
    <JournalNotice notice={notice} onExpire={setNotice} />
  </section>;
}
