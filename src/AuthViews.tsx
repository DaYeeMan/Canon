import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CanonAuth, RecoveryGrant } from './auth';
import { requestRoute } from './location';

const invalidLink = 'This reset link is missing, expired, or already used.';

export function SignIn({ auth, forgot }: { auth: CanonAuth; forgot: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(false);
    try { await auth.signIn(String(data.get('email')).trim(), String(data.get('password'))); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section className="auth">
    <h1>Sign in</h1>
    <p>Canon is a private journal. Use your provisioned account.</p>
    <form onSubmit={submit}>
      <label>Email<input name="email" type="email" autoComplete="username" required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <p role="alert">Could not sign in. Check your email and password or try again later.</p>}
      <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    <button className="text-button" disabled={busy} onClick={forgot}>Forgot password?</button>
  </section>;
}

export function PasswordRequest({ auth, back }: { auth: CanonAuth; back?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    setBusy(true);
    try { await auth.requestReset(email, `${window.location.origin}/`); }
    catch { /* Do not reveal account existence or provider diagnostics. */ }
    finally { setSent(true); setBusy(false); }
  }
  return <section className="auth">
    <h1>Request a password reset</h1>
    {sent ? <p role="status">If the account can receive a reset link, check your inbox. If nothing arrives, try again later.</p>
      : <form onSubmit={submit}>
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <button disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
      </form>}
    {back ? <button className="text-button" disabled={busy} onClick={back}>Back to sign in</button> : <a href="/#/">Back to sign in</a>}
  </section>;
}

export function Recovery({ auth, token }: { auth: CanonAuth; token: string | null }) {
  const [phase, setPhase] = useState<'ready' | 'verifying' | 'authenticator' | 'verified' | 'invalid' | 'done'>(token ? 'ready' : 'invalid');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingToken = useRef(token);
  const grant = useRef<RecoveryGrant | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; grant.current?.dispose(); grant.current = null; };
  }, []);

  async function verify() {
    const proof = pendingToken.current;
    if (!proof) return;
    pendingToken.current = null;
    setPhase('verifying');
    let result = null;
    try { result = await auth.verifyRecovery(proof); } catch { /* Fail closed. */ }
    if (!active.current) { result?.dispose(); return; }
    grant.current = result;
    setPhase(result?.verifyAuthenticator ? 'authenticator' : result ? 'verified' : 'invalid');
  }

  async function verifyAuthenticator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const challenge = grant.current?.verifyAuthenticator;
    if (!challenge || busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    event.currentTarget.reset();
    setError('');
    setBusy(true);
    let result;
    try { result = await challenge(code); } catch { result = 'rejected'; }
    if (!active.current) return;
    setBusy(false);
    if (result === 'rejected') { setError('Could not verify that code. Try the current code from your authenticator.'); return; }
    if (result === 'expired') {
      grant.current?.dispose();
      grant.current = null;
    }
    setPhase(result === 'verified' ? 'verified' : 'invalid');
  }

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grant.current || busy) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password'));
    if (password !== data.get('confirm')) { setError('The passwords do not match.'); return; }
    setError('');
    setBusy(true);
    let result;
    try { result = await grant.current.updatePassword(password); } catch { result = 'rejected'; }
    if (!active.current) return;
    setBusy(false);
    if (result === 'rejected') { setError('Could not update the password. Try a stronger password or request a new link.'); return; }
    grant.current?.dispose();
    grant.current = null;
    setPhase(result === 'updated' ? 'done' : 'invalid');
  }

  return <section className="auth">
    <h1>Reset password</h1>
    {phase === 'ready' && <button onClick={verify}>Continue password reset</button>}
    {phase === 'verifying' && <p role="status">Checking reset link…</p>}
    {phase === 'invalid' && <><p role="alert">{invalidLink}</p><a href={`/${requestRoute}`}>Request a new reset link</a></>}
    {phase === 'authenticator' && <form onSubmit={verifyAuthenticator}>
      <p>Enter the six-digit code from your authenticator to continue resetting your password.</p>
      <label>Authenticator code<input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{busy ? 'Verifying…' : 'Verify code'}</button>
    </form>}
    {phase === 'verified' && <form onSubmit={update}>
      <label>New password<input name="password" type="password" autoComplete="new-password" required /></label>
      <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" required /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
    </form>}
    {phase === 'done' && <p role="status">Password updated. Use your new password the next time you sign in.</p>}
    <a href="/#/">Back to Canon</a>
  </section>;
}
