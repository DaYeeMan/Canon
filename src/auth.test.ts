// @vitest-environment jsdom
import { waitFor } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowsAuthOnPage, createCanonAuth } from './auth';

const url = 'https://canon-test.example.invalid';
const key = 'sb_publishable_synthetic';
const email = 'provisioned@example.invalid';
const password = 'synthetic-password';
const token = 'synthetic-access';
const user = { id: 'a-test-user', aud: 'authenticated', email };
const session = () => ({ access_token: token, refresh_token: 'synthetic-refresh', expires_in: 3600, token_type: 'bearer', user });
const reply = (payload: object, status = 200) => Response.json(payload, { status });
const notExpected: typeof fetch = async () => { throw new Error('Unexpected mock fetch'); };

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('Supabase v2 auth seam with mocked transport', () => {
  it('requires an HTTPS page outside loopback development', () => {
    expect(allowsAuthOnPage('https://canon.example.invalid', false)).toBe(true);
    expect(allowsAuthOnPage('http://canon.example.invalid', true)).toBe(false);
    expect(allowsAuthOnPage('http://localhost:5173', false)).toBe(false);
    expect(allowsAuthOnPage('http://localhost:5173', true)).toBe(true);
  });

  it('allows HTTP only for loopback Supabase in development', () => {
    vi.stubEnv('DEV', true);
    try {
      expect(createCanonAuth('http://127.0.0.1:54321', key, notExpected)).not.toBeNull();
      expect(createCanonAuth('http://localhost:54321', key, notExpected)).not.toBeNull();
      expect(createCanonAuth('http://localhost.example.invalid:54321', key, notExpected)).toBeNull();
      vi.stubEnv('DEV', false);
      expect(createCanonAuth('http://127.0.0.1:54321', key, notExpected)).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

  it('rejects absent, insecure, and privileged configuration', () => {
    expect(createCanonAuth(undefined, key, notExpected)).toBeNull();
    expect(createCanonAuth(url, undefined, notExpected)).toBeNull();
    expect(createCanonAuth('http://canon-test.example.invalid', key, notExpected)).toBeNull();
    expect(createCanonAuth(url, 'sb_secret_synthetic', notExpected)).toBeNull();
    const legacy = (role: string) => `synthetic.${btoa(JSON.stringify({ role }))}.synthetic`;
    expect(createCanonAuth(url, legacy('service_role'), notExpected)).toBeNull();
    expect(createCanonAuth(url, legacy('anon'), notExpected)).not.toBeNull();
  });

  it('restores auth events, signs in by password, and signs out locally', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply(session()))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(false));
      await auth.signIn(email, password);
      expect(state).toHaveBeenLastCalledWith(true);
      await auth.signOut();
      expect(state).toHaveBeenLastCalledWith(false);
      expect(fetch.mock.calls.map(([input, init]) => [String(input), init?.method])).toEqual([
        [`${url}/auth/v1/token?grant_type=password`, 'POST'],
        [`${url}/auth/v1/logout?scope=local`, 'POST'],
      ]);
      expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ email, password });
    } finally { unsubscribe(); }
  });

  it('closes the journal gate at session expiry without another auth event', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(reply({ ...session(), expires_in: 120 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(false));
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      await auth.signIn(email, password);
      expect(state).toHaveBeenLastCalledWith(true);
      await vi.advanceTimersByTimeAsync(121_000);
      expect(state).toHaveBeenLastCalledWith(false);
      expect(fetch).toHaveBeenCalledOnce();
    } finally { unsubscribe(); vi.useRealTimers(); }
  });

  it('requests recovery without signing in or generating a browser-bound PKCE challenge', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(reply({}));
    const auth = createCanonAuth(url, key, fetch)!;
    const redirect = `${window.location.origin}/`;
    await auth.requestReset(email, redirect);
    expect(fetch).toHaveBeenCalledOnce();
    const [input, init] = fetch.mock.calls[0];
    const endpoint = new URL(String(input));
    expect(endpoint.origin + endpoint.pathname).toBe(`${url}/auth/v1/recover`);
    expect(endpoint.searchParams.get('redirect_to')).toBe(redirect);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({ email, code_challenge: null });
  });

  it('verifies a recovery token, isolates its session, updates once, then closes the grant', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply(session()))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(false));
      const grant = await auth.verifyRecovery('synthetic-token-hash');
      expect(grant).not.toBeNull();
      expect(localStorage.length).toBe(0);
      expect(await grant!.updatePassword(password)).toBe('updated');
      expect(await grant!.updatePassword(password)).toBe('expired');
      expect(state.mock.calls).toEqual([[false]]);
      expect(fetch.mock.calls.map(([input, init]) => [String(input), init?.method])).toEqual([
        [`${url}/auth/v1/verify`, 'POST'], [`${url}/auth/v1/user`, 'PUT'], [`${url}/auth/v1/logout?scope=local`, 'POST'],
      ]);
      expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ type: 'recovery', token_hash: 'synthetic-token-hash' });
      expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({ password });
      expect(new Headers(fetch.mock.calls[1][1]?.headers).get('authorization')).toBe(`Bearer ${token}`);
      expect(localStorage.length).toBe(0);
    } finally { unsubscribe(); }
  });

  it('does not grant password updates after the server rejects verification', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(reply({ code: 'otp_expired', msg: 'Expired' }, 403));
    const auth = createCanonAuth(url, key, fetch)!;
    expect(await auth.verifyRecovery('expired-synthetic-token')).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(0);
  });

  it('blocks update when a previously verified grant has expired', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(reply(session()));
    const auth = createCanonAuth(url, key, fetch)!;
    const grant = await auth.verifyRecovery('synthetic-token-hash');
    expect(grant).not.toBeNull();
    const expiredTime = Date.now() + 3601_000;
    vi.spyOn(Date, 'now').mockReturnValue(expiredTime);
    expect(await grant!.updatePassword(password)).toBe('expired');
    expect(fetch).toHaveBeenCalledOnce();
  });
});
