// @vitest-environment jsdom
import { waitFor } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowsAuthOnPage, createCanonAuth } from './auth';

const url = 'https://canon-test.example.invalid';
const key = 'sb_publishable_synthetic';
const email = 'provisioned@example.invalid';
const password = 'synthetic-password';
const access = (aal: string) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ aal, exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=+$/, '')}.synthetic`;
const token = access('aal2');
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
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(null));
      await auth.signIn(email, password);
      expect(state).toHaveBeenLastCalledWith(user.id);
      await auth.signOut();
      expect(state).toHaveBeenLastCalledWith(null);
      expect(fetch.mock.calls.map(([input, init]) => [String(input), init?.method])).toEqual([
        [`${url}/auth/v1/token?grant_type=password`, 'POST'],
        [`${url}/auth/v1/logout?scope=local`, 'POST'],
      ]);
      expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ email, password });
    } finally { unsubscribe(); }
  });

  it('keeps a password-only session pending until the SDK saves a verified TOTP session', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal1') }))
      .mockResolvedValueOnce(reply({ id: 'challenge' }))
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal2') }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(null));
      await auth.signIn(email, password);
      expect(state).toHaveBeenLastCalledWith({ pendingMfa: user.id });
      await auth.verifyMfa(user.id, 'synthetic-factor', '123456');
      expect(state).toHaveBeenLastCalledWith(user.id);
      expect(fetch.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
        '/auth/v1/token', '/auth/v1/factors/synthetic-factor/challenge', '/auth/v1/factors/synthetic-factor/verify',
      ]);
    } finally { unsubscribe(); }
  });

  it('closes the journal gate at session expiry without another auth event', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(reply({ ...session(), expires_in: 120 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(null));
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      await auth.signIn(email, password);
      expect(state).toHaveBeenLastCalledWith(user.id);
      await vi.advanceTimersByTimeAsync(121_000);
      expect(state).toHaveBeenLastCalledWith(null);
      expect(fetch).toHaveBeenCalledOnce();
    } finally { unsubscribe(); vi.useRealTimers(); }
  });

  it('restarts interrupted enrollment by removing the abandoned unverified setup', async () => {
    const abandoned = { id: 'abandoned', factor_type: 'totp', status: 'unverified', friendly_name: 'Canon' };
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal1') }))
      .mockResolvedValueOnce(reply({ ...user, factors: [abandoned] }))
      .mockResolvedValueOnce(reply({ id: abandoned.id }))
      .mockResolvedValueOnce(reply({ id: 'replacement', type: 'totp', totp: { qr_code: '<svg/>', secret: 'FAKESETUPKEY' } }));
    const auth = createCanonAuth(url, key, fetch)!;
    await auth.signIn(email, password);
    expect(await auth.enrollMfa(user.id)).toMatchObject({ id: 'replacement', qr: 'data:image/svg+xml,%3Csvg%2F%3E' });
    expect(fetch.mock.calls.map(([input, init]) => [new URL(String(input)).pathname, init?.method])).toEqual([
      ['/auth/v1/token', 'POST'], ['/auth/v1/user', 'GET'], ['/auth/v1/factors/abandoned', 'DELETE'], ['/auth/v1/factors', 'POST'],
    ]);
    expect(new Headers(fetch.mock.calls[2][1]?.headers).get('authorization')).toBe(
      new Headers(fetch.mock.calls[1][1]?.headers).get('authorization'),
    );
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
    const recoveryToken = access('aal1');
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply({ ...session(), access_token: recoveryToken }))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(null));
      const grant = await auth.verifyRecovery('synthetic-token-hash');
      expect(grant).not.toBeNull();
      expect(localStorage.length).toBe(0);
      expect(await grant!.updatePassword(password)).toBe('updated');
      expect(await grant!.updatePassword(password)).toBe('expired');
      expect(state.mock.calls).toEqual([[null]]);
      expect(fetch.mock.calls.map(([input, init]) => [String(input), init?.method])).toEqual([
        [`${url}/auth/v1/verify`, 'POST'], [`${url}/auth/v1/user`, 'GET'], [`${url}/auth/v1/user`, 'PUT'], [`${url}/auth/v1/logout?scope=local`, 'POST'],
      ]);
      expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ type: 'recovery', token_hash: 'synthetic-token-hash' });
      expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toMatchObject({ password });
      expect(new Headers(fetch.mock.calls[2][1]?.headers).get('authorization')).toBe(`Bearer ${recoveryToken}`);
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

  it('requires the enrolled authenticator in the isolated recovery session before changing a password', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal1') }))
      .mockResolvedValueOnce(reply({ ...user, factors: [{ id: 'existing-factor', factor_type: 'totp', status: 'verified' }] }))
      .mockResolvedValueOnce(reply({ id: 'rejected-challenge' }))
      .mockResolvedValueOnce(reply({ code: 'mfa_verification_failed', msg: 'Wrong code' }, 422))
      .mockResolvedValueOnce(reply({ id: 'accepted-challenge' }))
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal2') }))
      .mockResolvedValueOnce(reply(user))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const auth = createCanonAuth(url, key, fetch)!;
    const state = vi.fn();
    const unsubscribe = auth.subscribe(state);
    try {
      await waitFor(() => expect(state).toHaveBeenLastCalledWith(null));
      const grant = await auth.verifyRecovery('synthetic-recovery');
      expect(grant?.verifyAuthenticator).toBeTypeOf('function');
      expect(await grant!.updatePassword(password)).toBe('rejected');
      expect(await grant!.verifyAuthenticator!('123456')).toBe('rejected');
      expect(await grant!.verifyAuthenticator!('234567')).toBe('verified');
      expect(await grant!.updatePassword(password)).toBe('updated');
      expect(await grant!.updatePassword(password)).toBe('expired');
      expect(state.mock.calls).toEqual([[null]]);
      expect(localStorage.length).toBe(0);
      expect(fetch.mock.calls.map(([input, init]) => [new URL(String(input)).pathname, init?.method])).toEqual([
        ['/auth/v1/verify', 'POST'], ['/auth/v1/user', 'GET'],
        ['/auth/v1/factors/existing-factor/challenge', 'POST'], ['/auth/v1/factors/existing-factor/verify', 'POST'],
        ['/auth/v1/factors/existing-factor/challenge', 'POST'], ['/auth/v1/factors/existing-factor/verify', 'POST'],
        ['/auth/v1/user', 'PUT'], ['/auth/v1/logout', 'POST'],
      ]);
    } finally { unsubscribe(); }
  });

  it('blocks update when a previously verified grant has expired', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply({ ...session(), access_token: access('aal1') }))
      .mockResolvedValueOnce(reply(user));
    const auth = createCanonAuth(url, key, fetch)!;
    const grant = await auth.verifyRecovery('synthetic-token-hash');
    expect(grant).not.toBeNull();
    const expiredTime = Date.now() + 3601_000;
    vi.spyOn(Date, 'now').mockReturnValue(expiredTime);
    expect(await grant!.updatePassword(password)).toBe('expired');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it('scopes journal reads and versioned writes to the selected identity, using only the ordinary session', async () => {
  const requests: { url: URL; method?: string; body?: string; auth: string | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const endpoint = new URL(String(input));
    requests.push({ url: endpoint, method: init?.method, body: init?.body as string | undefined,
      auth: new Headers(init?.headers).get('authorization') });
    return endpoint.pathname.startsWith('/auth/') ? reply(session()) : reply(init?.method === 'POST' ? { id: 'episode-id', version: 'initial' } : []);
  };
  const auth = createCanonAuth(url, key, fetch)!;
  const unsubscribe = auth.subscribe(() => {});
  try {
    await auth.signIn(email, password);
    const store = auth.journal(user.id);
    const fields = { title: 'Undated', synopsis: null, storyline: null, season_id: null, rating: null,
      period_kind: 'undated' as const, period_start: null, period_end: null };
    const base = { ...fields, id: 'episode-id', version: 'earlier-version', trashed_at: null };
    await store.load();
    await store.save(fields, { id: base.id, version: null });
    expect(await store.save(fields, base)).toBeNull();
    expect(await store.move(base, true)).toBeNull();
    expect(await store.move({ ...base, trashed_at: 'some-time' }, false)).toBeNull();
    expect(await store.purge({ ...base, trashed_at: 'some-time' })).toBe(false);
    const api = requests.filter((r) => r.url.pathname.startsWith('/rest/'));
    expect(api.map((r) => r.method).sort()).toEqual(['DELETE', 'GET', 'GET', 'GET', 'PATCH', 'PATCH', 'PATCH', 'POST']);
    expect(api.every((r) => r.auth === `Bearer ${token}`)).toBe(true);
    for (const request of api) {
      if (request.method === 'POST') expect(JSON.parse(request.body!)).toMatchObject({ id: base.id, version: base.id, owner_id: user.id, period_start: null, period_end: null });
      else expect(request.url.searchParams.get('owner_id')).toBe(`eq.${user.id}`);
    }
    expect(api.filter((r) => r.method === 'PATCH' || r.method === 'DELETE').map((r) => [r.url.searchParams.get('id'), r.url.searchParams.get('version'), r.url.searchParams.get('trashed_at')])).toEqual([
      ['eq.episode-id', 'eq.earlier-version', 'is.null'], ['eq.episode-id', 'eq.earlier-version', 'is.null'],
      ['eq.episode-id', 'eq.earlier-version', 'not.is.null'], ['eq.episode-id', 'eq.earlier-version', 'not.is.null'],
    ]);
  } finally { unsubscribe(); }
});
