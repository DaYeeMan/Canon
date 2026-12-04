import { createClient, type Session } from '@supabase/supabase-js';

import { createEpisodeStore, type EpisodeStore } from './episodes';

type UpdateResult = 'updated' | 'expired' | 'rejected';
type AuthenticatorResult = 'verified' | 'expired' | 'rejected';
export interface RecoveryGrant {
  verifyAuthenticator?(code: string): Promise<AuthenticatorResult>;
  updatePassword(password: string): Promise<UpdateResult>;
  dispose(): void;
}

export type CanonIdentity = string | { pendingMfa: string } | null;
export type TotpSetup = { id: string; qr: string; secret: string };

export interface CanonAuth {
  subscribe(notify: (identity: CanonIdentity) => void): () => void;
  journal(identity: string): EpisodeStore;
  projectOrigin?: string;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  mfaFactor(identity: string): Promise<string | null>;
  enrollMfa(identity: string): Promise<TotpSetup>;
  verifyMfa(identity: string, factor: string, code: string): Promise<void>;
  requestReset(email: string, redirectTo: string): Promise<void>;
  verifyRecovery(tokenHash: string): Promise<RecoveryGrant | null>;
}

function claims(jwt: string) {
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/.test(part))) return null;
  try {
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as { aal?: unknown; exp?: unknown; role?: unknown } | null;
  } catch { return null; }
}

function publicKey(key: string) {
  return /^sb_publishable_[\w-]+$/.test(key) || claims(key)?.role === 'anon';
}

function unexpired(session: Session | null) {
  return !!session?.access_token && typeof session.expires_at === 'number' && session.expires_at * 1000 > Date.now();
}

const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]'];

export function allowsAuthOnPage(origin: string, development: boolean) {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' || (development && url.protocol === 'http:' && loopbackHosts.includes(url.hostname));
  } catch { return false; }
}

export function createCanonAuth(projectUrl?: string, key?: string, fetch?: typeof globalThis.fetch): CanonAuth | null {
  if (!projectUrl || !key || !publicKey(key)) return null;
  let url: URL;
  try { url = new URL(projectUrl); } catch { return null; }
  if (!allowsAuthOnPage(url.origin, import.meta.env.DEV) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
  const global = { fetch };
  // Recovery uses a typed token hash from the email template, not an implicit bearer-token callback.
  const options = { flowType: 'implicit' as const, detectSessionInUrl: false };
  const client = createClient(url.origin, key, { global, auth: options });
  const { auth } = client;
  let recoveryId = 0;
  const factorName = 'Canon';
  async function requirePending(identity: string) {
    const { data: { session }, error } = await auth.getSession();
    if (error || !session || !unexpired(session) || session.user?.id !== identity || claims(session.access_token)?.aal !== 'aal1') {
      throw new Error('Authenticator session unavailable');
    }
    return session;
  }

  async function factorsFor(target: typeof auth) {
    const { data, error } = await target.mfa.listFactors();
    if (error) throw new Error('Authenticator unavailable');
    const factor = data.totp[0];
    if (!factor && data.all.some(({ status }) => status === 'verified')) throw new Error('Authenticator unavailable');
    return { factor: factor?.id ?? null, all: data.all };
  }

  return {
    projectOrigin: url.origin,
    journal: (identity) => createEpisodeStore(client, identity),
    subscribe(notify) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let active = true;
      function scheduleExpiry(expiresAt: number) {
        const remaining = expiresAt - Date.now();
        if (remaining <= 0) notify(null);
        else timer = setTimeout(() => scheduleExpiry(expiresAt), Math.min(remaining, 2_147_483_647));
      }
      const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
        if (!active) return;
        clearTimeout(timer);
        // This claim drives UI only; PostgreSQL checks the provider-verified JWT.
        const jwt = session && claims(session.access_token);
        // The SDK's MFA event can contain the raw token response without expires_at.
        const expiresAt = session?.expires_at ?? (typeof jwt?.exp === 'number' ? jwt.exp : undefined);
        const aal = jwt?.aal;
        const account = event !== 'PASSWORD_RECOVERY' && typeof expiresAt === 'number' && expiresAt * 1000 > Date.now()
          ? session?.user?.id : null;
        const identity = account && aal === 'aal2' ? account : account && aal === 'aal1' ? { pendingMfa: account } : null;
        if (identity && expiresAt !== undefined) scheduleExpiry(expiresAt * 1000);
        notify(identity);
      });
      return () => {
        active = false;
        clearTimeout(timer);
        subscription.unsubscribe();
      };
    },
    async signIn(email, password) {
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error || !unexpired(data.session)) throw new Error('Sign-in failed');
    },
    async mfaFactor(identity) {
      await requirePending(identity);
      return (await factorsFor(auth)).factor;
    },
    async enrollMfa(identity) {
      await requirePending(identity);
      const { factor, all } = await factorsFor(auth);
      if (factor) throw new Error('Authenticator already configured');
      const abandoned = all.find((item) => item.factor_type === 'totp' && item.status === 'unverified' && item.friendly_name === factorName);
      if (abandoned) {
        // Bind deletion to AAL1 even if another tab upgrades the SDK session.
        // Supabase will reject deletion if the factor has since been verified.
        const session = await requirePending(identity);
        const response = await (fetch ?? globalThis.fetch)(`${url.origin}/auth/v1/factors/${encodeURIComponent(abandoned.id)}`, {
          method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
        });
        if (!response.ok) throw new Error('Could not restart authenticator setup');
      }
      await requirePending(identity);
      const { data, error } = await auth.mfa.enroll({ factorType: 'totp', issuer: factorName, friendlyName: factorName });
      if (error || !data.totp?.qr_code.startsWith('data:image/svg+xml;utf-8,')) throw new Error('Authenticator setup unavailable');
      const svg = data.totp.qr_code.slice('data:image/svg+xml;utf-8,'.length);
      return { id: data.id, qr: `data:image/svg+xml,${encodeURIComponent(svg)}`, secret: data.totp.secret };
    },
    async verifyMfa(identity, factorId, code) {
      if (!/^\d{6}$/.test(code)) throw new Error('Invalid authenticator code');
      await requirePending(identity);
      const { data, error } = await auth.mfa.challengeAndVerify({ factorId, code });
      if (error || claims(data.access_token)?.aal !== 'aal2') throw new Error('Authenticator verification failed');
    },
    async signOut() {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw new Error('Sign-out failed');
    },
    async requestReset(email, redirectTo) {
      const { error } = await auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw new Error('Reset request failed');
    },
    async verifyRecovery(tokenHash) {
      if (!tokenHash.trim()) return null;
      const recovery = createClient(url.origin, key, { global, auth: {
        ...options, storageKey: `canon-recovery-${++recoveryId}`, persistSession: false, autoRefreshToken: false,
      } }).auth;
      let closed = false;
      let updating = false;
      let checking: Promise<AuthenticatorResult> | undefined;
      function close() {
        if (closed) return Promise.resolve();
        closed = true;
        // Wait for an in-flight challenge to finish saving its new session before revoking it.
        return Promise.resolve(checking).catch(() => {}).then(() => recovery.signOut({ scope: 'local' })).then(() => {}, () => {});
      }
      const { data, error } = await recovery.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      const verified = data.session;
      if (error || !verified?.user?.id || !unexpired(verified)) return null;
      const recoveryIdentity = verified.user.id;
      let expected = verified.access_token;
      let factor: string | null;
      try { ({ factor } = await factorsFor(recovery)); }
      catch { await close(); return null; }
      let needsMfa = !!factor;
      async function current() {
        if (closed || !unexpired(verified)) return false;
        const { data: { session }, error } = await recovery.getSession();
        return !closed && !error && unexpired(session) && session?.access_token === expected;
      }
      async function elevate(factorId: string, code: string): Promise<AuthenticatorResult> {
        try {
          if (!await current()) return 'expired';
          const result = await recovery.mfa.challengeAndVerify({ factorId, code });
          if (closed || !unexpired(verified)) return 'expired';
          if (result.error || claims(result.data.access_token)?.aal !== 'aal2' || result.data.user?.id !== recoveryIdentity) return 'rejected';
          expected = result.data.access_token;
          needsMfa = false;
          return 'verified';
        } catch { return closed || !unexpired(verified) ? 'expired' : 'rejected'; }
      }
      return {
        dispose() { void close(); },
        verifyAuthenticator: factor ? async (code) => {
          if (closed || !unexpired(verified)) return 'expired';
          if (!needsMfa || checking || !/^\d{6}$/.test(code)) return 'rejected';
          checking = elevate(factor, code);
          try { return await checking; }
          finally { checking = undefined; }
        } : undefined,
        async updatePassword(password) {
          if (closed || !unexpired(verified)) return 'expired';
          if (updating || needsMfa) return 'rejected';
          updating = true;
          try {
            if (!await current()) return 'expired';
            const result = await recovery.updateUser({ password });
            if (result.error?.code === 'insufficient_aal') return 'rejected';
            if (result.error) return unexpired(verified) && !['session_not_found', 'session_expired', 'bad_jwt'].includes(result.error.code ?? '') && result.error.status !== 401
              ? 'rejected' : 'expired';
            await close();
            return 'updated';
          } catch { return unexpired(verified) ? 'rejected' : 'expired'; }
          finally { updating = false; }
        },
      };
    },
  };
}
