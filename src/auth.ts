import { createClient, type Session } from '@supabase/supabase-js';

import { createEpisodeStore, type EpisodeStore } from './episodes';

type UpdateResult = 'updated' | 'expired' | 'rejected';
export interface RecoveryGrant {
  updatePassword(password: string): Promise<UpdateResult>;
  dispose(): void;
}

export interface CanonAuth {
  subscribe(notify: (identity: string | null) => void): () => void;
  journal(identity: string): EpisodeStore;
  projectOrigin?: string;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  requestReset(email: string, redirectTo: string): Promise<void>;
  verifyRecovery(tokenHash: string): Promise<RecoveryGrant | null>;
}

function publicKey(key: string) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  const parts = key.split('.');
  if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/.test(part))) return false;
  try {
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))?.role === 'anon';
  } catch { return false; }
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
        const expiresAt = session?.expires_at;
        const identity = event !== 'PASSWORD_RECOVERY' && session?.user?.id && session.access_token &&
          typeof expiresAt === 'number' && expiresAt * 1000 > Date.now() ? session.user.id : null;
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
      function close() {
        if (closed) return Promise.resolve();
        closed = true;
        return recovery.signOut({ scope: 'local' }).then(() => {}, () => {});
      }
      const { data, error } = await recovery.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      const verified = data.session;
      if (error || !verified || !unexpired(verified)) return null;
      return {
        dispose() { void close(); },
        async updatePassword(password) {
          if (closed || !unexpired(verified)) return 'expired';
          if (updating) return 'rejected';
          updating = true;
          try {
            const { data: { session }, error } = await recovery.getSession();
            if (closed || error || !unexpired(verified) || !unexpired(session) || session?.access_token !== verified.access_token) return 'expired';
            const result = await recovery.updateUser({ password });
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
