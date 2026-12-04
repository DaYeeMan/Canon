// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { CanonAuth, RecoveryGrant } from './auth';
import { createLocationStore } from './location';
import type { Episode } from './episodes';

const email = 'provisioned@example.invalid';
const password = 'synthetic-password';
const resetPath = '/#/reset-password';
const resetLink = `${resetPath}?type=recovery&token_hash=fake-token`;
const heading = (name: string) => screen.getByRole('heading', { level: 1, name });
const button = (name: string) => screen.getByRole('button', { name });
const enter = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name, { exact: true }), { target: { value } });
const hideJournal = () => expect(screen.queryByText('The Long Way Home')).toBeNull();
const row: Episode = { id: 'blue-hour', title: 'The Long Way Home', synopsis: 'A late train', storyline: null, season_id: null,
  period_kind: 'undated', period_start: null, period_end: null, trashed_at: null, version: 'version', rating: null, created_at: '2026-01-01T00:00:00Z' };
const identity = (signedIn: boolean) => signedIn ? 'test-owner' : null;
function deferredCapability() {
  let resolve!: (allowed: boolean) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function setup(path = '/', signedIn: boolean | null = false, options: {
  allowed?: (account: string, signal: AbortSignal) => Promise<boolean>; empty?: boolean;
} = {}) {
  window.history.replaceState(null, '', path);
  let listener: (value: string | { pendingMfa: string } | null) => void;
  const backup = vi.fn().mockRejectedValue(new Error('upstream private detail'));
  const load = vi.fn(async () => ({ episodes: options.empty ? [] : [row], seasons: [], currentSeasonId: null }));
  const canBackup = vi.fn((account: string, signal: AbortSignal) => options.allowed?.(account, signal) ?? Promise.resolve(account === identity(true)));
  const auth = {
    subscribe: vi.fn((notify: typeof listener) => {
      listener = notify;
      if (signedIn !== null) notify(identity(signedIn));
      return () => {};
    }),
    journal: vi.fn<CanonAuth['journal']>((account) => ({
      backup, canBackup: (signal: AbortSignal) => canBackup(account, signal), load, save: vi.fn(), move: vi.fn(), purge: vi.fn(),
      setCurrentSeason: vi.fn(), createSeason: vi.fn(), renameSeason: vi.fn(), deleteSeason: vi.fn(),
    })),
    signIn: vi.fn<CanonAuth['signIn']>(async () => listener(identity(true))),
    signOut: vi.fn<CanonAuth['signOut']>(async () => listener(null)),
    requestReset: vi.fn<CanonAuth['requestReset']>().mockResolvedValue(undefined),
    verifyRecovery: vi.fn<CanonAuth['verifyRecovery']>(),
    mfaFactor: vi.fn<(identity: string) => Promise<string | null>>(),
    enrollMfa: vi.fn<(identity: string) => Promise<{ id: string; qr: string; secret: string }>>(),
    verifyMfa: vi.fn<(identity: string, factor: string, code: string) => Promise<void>>(),
  };
  const location = createLocationStore();
  const view = (client: CanonAuth) => <StrictMode><App auth={client} location={location} /></StrictMode>;
  const { rerender } = render(view(auth));
  return { auth, backup, load, canBackup, mfaPending: () => act(() => listener({ pendingMfa: identity(true)! })), changeAuth: (client: CanonAuth) => rerender(view(client)), session: (value: boolean | string) =>
    act(() => listener(typeof value === 'string' ? value : identity(value))) };
}

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(cleanup);

describe('journal session gate', () => {
  it('offers a public, Canon-specific privacy notice without loading the journal', () => {
    const { load } = setup();
    fireEvent.click(screen.getByRole('link', { name: 'Privacy' }));
    return screen.findByRole('heading', { name: 'Privacy' }).then(() => {
      expect(screen.getByRole('link', { name: 'dymteam23@gmail.com' }).getAttribute('href')).toBe('mailto:dymteam23@gmail.com');
      expect(screen.getByText(/not end-to-end encrypted/i)).toBeTruthy();
      expect(screen.getByText(/not encrypted/i)).toBeTruthy();
      expect(load).not.toHaveBeenCalled();
    });
  });

  it('does not read a private deep link until MFA succeeds and does not re-prompt on navigation', async () => {
    const { auth, load, mfaPending, session } = setup('/#/edit/blue-hour');
    auth.mfaFactor.mockResolvedValue('synthetic-factor');
    auth.verifyMfa.mockRejectedValueOnce(new Error('provider detail')).mockImplementationOnce(async () => { session(true); });
    mfaPending();
    const verify = await screen.findByRole('button', { name: 'Verify code' });
    expect(load).not.toHaveBeenCalled();
    enter('Authenticator code', '123456');
    fireEvent.click(verify);
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).not.toContain('provider detail');
    expect(load).not.toHaveBeenCalled();
    enter('Authenticator code', '234567');
    fireEvent.click(verify);
    expect(await screen.findByDisplayValue(row.title)).toBeTruthy();
    expect(auth.verifyMfa.mock.calls).toEqual([['test-owner', 'synthetic-factor', '123456'], ['test-owner', 'synthetic-factor', '234567']]);
    expect(window.location.hash).toBe('#/edit/blue-hour');
    expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  });

  it('keeps setup material out of the journal and removes it after enrollment verification', async () => {
    const { auth, load, mfaPending, session } = setup();
    auth.mfaFactor.mockResolvedValue(null);
    auth.enrollMfa.mockResolvedValue({ id: 'new-factor', qr: 'data:image/svg+xml,%3Csvg%2F%3E', secret: 'FAKESETUPKEY' });
    auth.verifyMfa.mockImplementation(async () => { session(true); });
    mfaPending();
    fireEvent.click(await screen.findByRole('button', { name: 'Set up authenticator' }));
    expect(await screen.findByRole('img', { name: 'Canon authenticator setup QR code' })).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    enter('Authenticator code', '012345');
    fireEvent.click(button('Verify code'));
    expect(await screen.findByRole('heading', { name: 'Unassigned' })).toBeTruthy();
    expect(auth.verifyMfa).toHaveBeenCalledWith('test-owner', 'new-factor', '012345');
    expect(screen.queryByText('FAKESETUPKEY')).toBeNull();
  });

  it('fails closed without auth configuration and scrubs callback material', () => {
    window.history.replaceState(null, '', resetLink);
    render(<App auth={null} location={createLocationStore()} />);
    expect(heading('Sign-in unavailable')).toBeTruthy();
    expect(window.location.hash).toBe('#/reset-password');
    hideJournal();
  });

  it('does not show the journal while restoring a session or after one is lost', async () => {
    const { session } = setup('/', null);
    hideJournal();
    session(true);
    expect(await screen.findByRole('heading', { name: 'Unassigned' })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Undated episodes' })).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('link', { name: row.title }));
    expect(await screen.findByRole('heading', { name: row.title, level: 1 })).toBeTruthy();
    session(false);
    expect(heading('Sign in')).toBeTruthy();
    expect(screen.queryByDisplayValue(row.title)).toBeNull();
  });

  it('preserves a deep link through sign-in, then hides it on sign-out', async () => {
    const { auth } = setup('/#/edit/blue-hour');
    expect(heading('Sign in')).toBeTruthy();
    expect(screen.queryByText(/sign up|create account/i)).toBeNull();
    expect(screen.queryByDisplayValue(row.title)).toBeNull();
    enter('Email', email);
    enter('Password', password);
    fireEvent.click(button('Sign in'));
    expect(await screen.findByDisplayValue(row.title)).toBeTruthy();
    expect(auth.signIn).toHaveBeenCalledWith(email, password);
    expect(window.location.hash).toBe('#/edit/blue-hour');
    fireEvent.click(button('Sign out'));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(screen.queryByDisplayValue(row.title)).toBeNull();
  });

  it('reports failed sign-in without exposing provider details', async () => {
    const { auth } = setup();
    auth.signIn.mockRejectedValue(new Error('private diagnostic'));
    enter('Email', email);
    enter('Password', password);
    fireEvent.click(button('Sign in'));
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toMatch(/could not sign in/i);
    expect(screen.queryByText('private diagnostic')).toBeNull();
    hideJournal();
  });

  it('gates the backup deep link, starts export explicitly, and hides it when the session is lost', async () => {
    const { session, backup, load } = setup('/#/backup', null, { empty: true });
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    session(true);
    const download = await screen.findByRole('button', { name: 'Download backup ZIP' });
    expect(load).not.toHaveBeenCalled();
    expect(backup).not.toHaveBeenCalled();
    fireEvent.click(download);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).not.toContain('upstream private detail');
    expect(backup).toHaveBeenCalledOnce();
    session(false);
    expect(heading('Sign in')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
  });

  it('rejects the exact Backup deep link for an unrelated session and hides the archive link', async () => {
    const { session, load, backup } = setup('/#/backup');
    session('unrelated');
    await screen.findByRole('heading', { name: 'Backup unavailable.' });
    expect(window.location.hash).toBe('#/backup');
    expect(screen.queryByRole('heading', { name: 'Journal backup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(backup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'Episodes' }));
    await screen.findByRole('heading', { name: 'Unassigned' });
    expect(screen.queryByRole('link', { name: 'Backup' })).toBeNull();
  });

  it('keeps the archive Backup link hidden until the owner capability resolves, even for an empty journal', async () => {
    const pending = deferredCapability();
    setup('/', true, { allowed: () => pending.promise, empty: true });
    await screen.findByText('No seasons yet. Create a season in Manage seasons to organize your episodes.');
    expect(screen.queryByRole('link', { name: 'Backup' })).toBeNull();
    await act(async () => pending.resolve(true));
    expect(screen.getByRole('link', { name: 'Backup' }).getAttribute('href')).toBe('#/backup');
  });

  it('ignores a late owner capability after account switch and closes on capability error', async () => {
    const old = deferredCapability();
    const next = deferredCapability();
    const { session, canBackup, load } = setup('/#/backup', true, {
      allowed: (account) => account === identity(true) ? old.promise : next.promise,
    });
    expect(screen.getByText('Checking backup access…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    session('unrelated');
    expect(canBackup.mock.calls.filter(([account]) => account === identity(true)).every(([, signal]) => signal.aborted)).toBe(true);
    await act(async () => old.resolve(true));
    expect(screen.getByText('Checking backup access…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    await act(async () => next.reject(new Error('private capability diagnostic')));
    expect(heading('Backup unavailable.')).toBeTruthy();
    expect(screen.queryByText('private capability diagnostic')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('drops a resolved owner grant immediately on account switch', async () => {
    const unrelated = deferredCapability();
    const { session } = setup('/#/backup', true, {
      allowed: (account) => account === identity(true) ? Promise.resolve(true) : unrelated.promise,
    });
    await screen.findByRole('button', { name: 'Download backup ZIP' });
    session('unrelated');
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    await act(async () => unrelated.resolve(false));
    expect(heading('Backup unavailable.')).toBeTruthy();
  });

  it('does not reuse a Backup grant for the same identity in a different project scope', async () => {
    const { auth, changeAuth } = setup('/#/backup', true);
    await screen.findByRole('button', { name: 'Download backup ZIP' });
    const pending = deferredCapability();
    const otherScope = { ...auth, projectOrigin: 'https://other.example.invalid', journal: (account: string) => ({
      ...auth.journal(account), canBackup: () => pending.promise,
    }) };
    changeAuth(otherScope);
    expect(screen.getByText('Checking backup access…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download backup ZIP' })).toBeNull();
    await act(async () => pending.resolve(false));
    expect(heading('Backup unavailable.')).toBeTruthy();
  });

  it('keeps an authenticated not-found editor route usable', async () => {
    setup('/#/edit/missing', true);
    expect(await screen.findByText('Episode not found.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Episodes' })).toBeTruthy();
  });

  it('keeps only the existing synthetic flow available when explicitly unconfigured for demo', async () => {
    render(<App auth={null} demo location={createLocationStore()} />);
    expect(heading('Small Hours')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Episodes' })).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(screen.getByRole('link', { name: 'A Quiet Sunday' }));
    expect(await screen.findByRole('heading', { name: 'A Quiet Sunday' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'New episode' })).toBeNull();
  });
});

describe('password recovery UI', () => {
  it.each([false, true])('gives the same non-enumerating request result (error: %s)', async (fail) => {
    const { auth } = setup('/#/edit/blue-hour');
    if (fail) auth.requestReset.mockRejectedValue(new Error('synthetic provider detail'));
    fireEvent.click(button('Forgot password?'));
    enter('Email', email);
    fireEvent.click(button('Send reset link'));
    expect((await screen.findByText(/if the account can receive a reset link/i)).textContent).not.toContain(email);
    expect(auth.requestReset).toHaveBeenCalledWith(email, `${window.location.origin}/`);
    expect(screen.queryByText('synthetic provider detail')).toBeNull();
    fireEvent.click(button('Back to sign in'));
    expect(heading('Sign in')).toBeTruthy();
    expect(window.location.hash).toBe('#/edit/blue-hour');
  });

  it.each([
    resetPath,
    '/?error=access_denied&error_code=otp_expired&error_description=synthetic',
    '/#access_token=fake&refresh_token=fake&type=recovery',
    '/?code=fake#/episode/blue-hour',
    `${resetLink}&token_hash=duplicate`,
    `${resetPath}?type=signup&token_hash=fake-token`,
  ])('fails closed for missing or unsupported callback %s, even with normal auth', (path) => {
    const { auth } = setup(path, true);
    expect(heading('Reset password')).toBeTruthy();
    expect(screen.getByText(/missing, expired, or already used/i)).toBeTruthy();
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(auth.subscribe).not.toHaveBeenCalled();
    expect(auth.verifyRecovery).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(resetPath);
    hideJournal();
  });

  it('handles a reset link entered while the journal is open', async () => {
    const { auth } = setup('/', true);
    await screen.findByRole('link', { name: row.title });
    act(() => {
      window.history.pushState(null, '', resetLink);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(button('Continue password reset')).toBeTruthy();
    expect(window.location.hash).toBe('#/reset-password');
    expect(auth.verifyRecovery).not.toHaveBeenCalled();
    hideJournal();
  });

  it('verifies a direct link before accepting matching passwords and never mounts the journal', async () => {
    const { auth } = setup(resetLink, true);
    let grant!: (value: RecoveryGrant) => void;
    auth.verifyRecovery.mockReturnValue(new Promise((resolve) => { grant = resolve; }));
    const updatePassword = vi.fn<RecoveryGrant['updatePassword']>().mockResolvedValue('updated');
    const dispose = vi.fn<RecoveryGrant['dispose']>();
    expect(window.location.hash).toBe('#/reset-password');
    expect(auth.verifyRecovery).not.toHaveBeenCalled();
    fireEvent.click(button('Continue password reset'));
    expect(auth.verifyRecovery).toHaveBeenCalledExactlyOnceWith('fake-token');
    expect(screen.queryByLabelText('New password')).toBeNull();
    hideJournal();
    await act(async () => grant({ updatePassword, dispose }));
    enter('New password', password);
    enter('Confirm new password', 'not-the-same');
    fireEvent.click(button('Update password'));
    expect(screen.getByRole('alert').textContent).toMatch(/do not match/i);
    expect(updatePassword).not.toHaveBeenCalled();
    enter('Confirm new password', password);
    fireEvent.click(button('Update password'));
    expect(await screen.findByText(/password updated/i)).toBeTruthy();
    expect(updatePassword).toHaveBeenCalledExactlyOnceWith(password);
    expect(dispose).toHaveBeenCalledOnce();
    expect(auth.subscribe).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('New password')).toBeNull();
    hideJournal();
  });

  it('offers a new request after rejected verification', async () => {
    const { auth } = setup(resetLink);
    auth.verifyRecovery.mockResolvedValue(null);
    fireEvent.click(button('Continue password reset'));
    expect(await screen.findByText(/missing, expired, or already used/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new reset link' }).getAttribute('href')).toBe('/#/forgot-password');
    expect(screen.queryByLabelText('New password')).toBeNull();
    hideJournal();
  });

  it('requires the authenticator before exposing the new password form when recovery needs MFA', async () => {
    const { auth, load } = setup(resetLink);
    const verifyAuthenticator = vi.fn().mockResolvedValueOnce('rejected').mockResolvedValueOnce('verified');
    const updatePassword = vi.fn().mockResolvedValue('updated');
    auth.verifyRecovery.mockResolvedValue({ verifyAuthenticator, updatePassword, dispose: vi.fn() });
    fireEvent.click(button('Continue password reset'));
    const verify = await screen.findByRole('button', { name: 'Verify code' });
    expect(screen.queryByLabelText('New password')).toBeNull();
    enter('Authenticator code', '123456');
    fireEvent.click(verify);
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not verify/i);
    expect(updatePassword).not.toHaveBeenCalled();
    enter('Authenticator code', '234567');
    fireEvent.click(verify);
    await screen.findByLabelText('New password', { exact: true });
    expect(verifyAuthenticator.mock.calls).toEqual([['123456'], ['234567']]);
    expect(load).not.toHaveBeenCalled();
  });

  it('closes the form if the verified session expires before update', async () => {
    const { auth } = setup(resetLink);
    const dispose = vi.fn<RecoveryGrant['dispose']>();
    auth.verifyRecovery.mockResolvedValue({ updatePassword: async () => 'expired', dispose });
    fireEvent.click(button('Continue password reset'));
    await screen.findByLabelText('New password', { exact: true });
    enter('New password', password);
    enter('Confirm new password', password);
    fireEvent.click(button('Update password'));
    expect(await screen.findByText(/missing, expired, or already used/i)).toBeTruthy();
    expect(dispose).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });
});
