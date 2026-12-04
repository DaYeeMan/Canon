import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CanonAuth, TotpSetup } from './auth';

type Factor = { id: string } | TotpSetup;

export function MfaView({ auth, identity, signOut }: { auth: CanonAuth; identity: string; signOut: () => Promise<void> }) {
  const [factor, setFactor] = useState<Factor | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    auth.mfaFactor(identity).then((id) => {
      if (current) setFactor(id ? { id } : null);
    }, () => {
      if (current) setError('Could not check your authenticator. Try again.');
    });
    return () => { current = false; };
  }, [auth, identity, attempt]);

  async function enroll() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const setup = await auth.enrollMfa(identity);
      if (active.current) setFactor(setup);
    } catch {
      if (active.current) setError('Could not set up your authenticator. Try signing out and back in.');
    } finally { if (active.current) setBusy(false); }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factor || busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    if (!/^\d{6}$/.test(code)) { setError('Enter a six-digit code.'); return; }
    event.currentTarget.reset();
    setError('');
    setBusy(true);
    try { await auth.verifyMfa(identity, factor.id, code); }
    catch { if (active.current) setError('Could not verify that code. Try the current code from your authenticator.'); }
    finally { if (active.current) setBusy(false); }
  }

  const setup = factor && 'qr' in factor ? factor : null;
  return <section className="auth">
    <h1>{factor === null || setup ? 'Set up an authenticator' : 'Verify your sign-in'}</h1>
    {factor === undefined && !error && <p role="status">Checking authenticator…</p>}
    {factor === undefined && error && <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>}
    {factor === null && <>
      <p>Add Canon to an authenticator app to protect your journal.</p>
      <button type="button" disabled={busy} onClick={enroll}>{busy ? 'Starting setup…' : 'Set up authenticator'}</button>
    </>}
    {setup && <>
      <p>Scan this QR code in your authenticator app, then enter the six-digit code it shows. Keep your setup key private.</p>
      <img className="auth-qr" src={setup.qr} width="176" height="176" alt="Canon authenticator setup QR code" />
      <details><summary>Enter a setup key instead</summary><p><code className="auth-setup-key">{setup.secret}</code></p></details>
    </>}
    {factor && <>
      {!setup && <p>Enter the six-digit code from your authenticator app.</p>}
      <form onSubmit={verify}>
        <label>Authenticator code<input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
        <button disabled={busy}>{busy ? 'Verifying…' : 'Verify code'}</button>
      </form>
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="text-button" type="button" disabled={busy} onClick={signOut}>Sign out</button>
  </section>;
}
