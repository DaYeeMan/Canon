// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { CanonAuth, RecoveryGrant } from './auth';
import { createLocationStore } from './location';

const email = 'provisioned@example.invalid';
const password = 'synthetic-password';
const resetPath = '/#/reset-password';
const resetLink = `${resetPath}?type=recovery&token_hash=fake-token`;
const heading = (name: string) => screen.getByRole('heading', { level: 1, name });
const button = (name: string) => screen.getByRole('button', { name });
const enter = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name, { exact: true }), { target: { value } });
const hideJournal = () => expect(screen.queryByText('The Long Way Home')).toBeNull();

function setup(path = '/', signedIn: boolean | null = false) {
  window.history.replaceState(null, '', path);
  let listener: (value: boolean) => void;
  const auth = {
    subscribe: vi.fn<CanonAuth['subscribe']>((notify) => {
      listener = notify;
      if (signedIn !== null) notify(signedIn);
      return () => {};
    }),
    signIn: vi.fn<CanonAuth['signIn']>(async () => listener(true)),
    signOut: vi.fn<CanonAuth['signOut']>(async () => listener(false)),
    requestReset: vi.fn<CanonAuth['requestReset']>().mockResolvedValue(undefined),
    verifyRecovery: vi.fn<CanonAuth['verifyRecovery']>(),
  };
  render(<StrictMode><App auth={auth} location={createLocationStore()} /></StrictMode>);
  return { auth, session: (value: boolean) => act(() => listener(value)) };
}

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(cleanup);

describe('journal session gate', () => {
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
    expect(heading('Small Hours')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Episodes' })).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(screen.getByRole('link', { name: 'A Quiet Sunday' }));
    expect(await screen.findByRole('heading', { name: 'A Quiet Sunday' })).toBeTruthy();
    session(false);
    expect(heading('Sign in')).toBeTruthy();
    expect(screen.queryByText('Coffee, rain, and nowhere to be.')).toBeNull();
  });

  it('preserves a deep link through sign-in, then hides it on sign-out', async () => {
    const { auth } = setup('/#/episode/blue-hour');
    expect(heading('Sign in')).toBeTruthy();
    expect(screen.queryByText(/sign up|create account/i)).toBeNull();
    expect(screen.queryByText('Blue Hour')).toBeNull();
    enter('Email', email);
    enter('Password', password);
    fireEvent.click(button('Sign in'));
    expect(await screen.findByRole('heading', { name: 'Blue Hour' })).toBeTruthy();
    expect(auth.signIn).toHaveBeenCalledWith(email, password);
    expect(window.location.hash).toBe('#/episode/blue-hour');
    fireEvent.click(button('Sign out'));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(screen.queryByText('Blue Hour')).toBeNull();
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

  it('keeps an authenticated not-found episode route usable', () => {
    setup('/#/episode/missing', true);
    expect(heading('Episode not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to Small Hours' })).toBeTruthy();
  });
});

describe('password recovery UI', () => {
  it.each([false, true])('gives the same non-enumerating request result (error: %s)', async (fail) => {
    const { auth } = setup('/#/episode/blue-hour');
    if (fail) auth.requestReset.mockRejectedValue(new Error('synthetic provider detail'));
    fireEvent.click(button('Forgot password?'));
    enter('Email', email);
    fireEvent.click(button('Send reset link'));
    expect((await screen.findByText(/if the account can receive a reset link/i)).textContent).not.toContain(email);
    expect(auth.requestReset).toHaveBeenCalledWith(email, `${window.location.origin}/`);
    expect(screen.queryByText('synthetic provider detail')).toBeNull();
    fireEvent.click(button('Back to sign in'));
    expect(heading('Sign in')).toBeTruthy();
    expect(window.location.hash).toBe('#/episode/blue-hour');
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

  it('handles a reset link entered while the journal is open', () => {
    const { auth } = setup('/', true);
    expect(heading('Small Hours')).toBeTruthy();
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
