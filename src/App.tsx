import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CanonAuth, CanonIdentity } from './auth';
import { requestRoute, resetRoute, type createLocationStore } from './location';
import { PasswordRequest, Recovery, SignIn } from './AuthViews';
import { EpisodeJournal } from './EpisodeJournal';
import { MfaView } from './MfaView';
import { PrivacyNotice } from './PrivacyNotice';

const season = 'Small Hours';
const seasonLink = '#/';
const privacyLink = '#/privacy';
const episodeRoot = '#/episode/';
const episodes = [
  { id: 'long-way-home', title: 'The Long Way Home', synopsis: 'A late train and a walk across town.' },
  { id: 'a-quiet-sunday', title: 'A Quiet Sunday', synopsis: 'Coffee, rain, and nowhere to be.' },
  { id: 'blue-hour', title: 'Blue Hour', synopsis: 'The first evening warm enough to sit outside.' },
];

export default function App({ auth, location, demo = false }: { auth: CanonAuth | null; demo?: boolean; location: ReturnType<typeof createLocationStore> }) {
  const route = useSyncExternalStore(location.subscribe, location.getSnapshot);
  let view;
  if (route.hash === privacyLink) view = <PrivacyNotice />;
  else if (!auth && demo && route.hash !== resetRoute && route.hash !== requestRoute) view = <><p className="label">Synthetic demo</p><DemoJournal hash={route.hash} /></>;
  else if (!auth) view = <section className="auth"><h1>Sign-in unavailable</h1><p>Canon authentication is not configured.</p></section>;
  else if (route.hash === resetRoute) view = <Recovery key={route.revision} auth={auth} token={route.recoveryToken} />;
  else if (route.hash === requestRoute) view = <PasswordRequest auth={auth} />;
  else view = <JournalGate key={auth.projectOrigin} auth={auth} hash={route.hash} />;
  return <>
    <header className="page-header"><div className="wrap header-content"><span className="brand">Canon</span></div></header>
    <main className="wrap">{view}</main>
    {route.hash !== privacyLink && <footer className="wrap"><div className="site-footer"><a href={privacyLink}>Privacy</a></div></footer>}
  </>;
}

function JournalGate({ auth, hash }: { auth: CanonAuth; hash: string }) {
  const [identity, setIdentity] = useState<CanonIdentity | undefined>(undefined);
  const [request, setRequest] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => auth.subscribe(setIdentity), [auth]);

  async function signOut() {
    setLeaving(true);
    setFailed(false);
    try { await auth.signOut(); setIdentity(null); }
    catch { setFailed(true); }
    finally { setLeaving(false); }
  }

  if (leaving) return <p role="status">Signing out…</p>;
  if (identity === undefined) return <p role="status">Checking session…</p>;
  if (!identity) return request ? <PasswordRequest auth={auth} back={() => setRequest(false)} />
    : <SignIn auth={auth} forgot={() => setRequest(true)} />;
  if (failed) return <section className="auth"><h1>Sign-out incomplete</h1><p role="alert">Could not sign out. Try again.</p><button onClick={signOut}>Retry sign out</button></section>;
  if (typeof identity !== 'string') return <MfaView key={identity.pendingMfa} auth={auth} identity={identity.pendingMfa} signOut={signOut} />;
  return <SignedInJournal key={identity} auth={auth} identity={identity} hash={hash} signOut={signOut} />;
}

function DemoJournal({ hash }: { hash: string }) {
  const showSeason = hash === '' || hash === seasonLink;
  const episode = hash.startsWith(episodeRoot)
    ? episodes.find(({ id }) => episodeRoot + id === hash)
    : undefined;

  return (
    <>
        {showSeason ? (
          <>
            <p className="label">Season 01</p>
            <h1>{season}</h1>
            <ol className="episodes" aria-label="Episodes">
              {episodes.map(({ id, title, synopsis }) => (
                <li key={id}>
                  <a href={episodeRoot + id}>{title}</a>
                  <p>{synopsis}</p>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <article>
            <a href={seasonLink}>Back to {season}</a>
            {episode ? (
              <>
                <p className="label">Season 01 · Episode {episodes.indexOf(episode) + 1}</p>
                <h1>{episode.title}</h1>
                <p>{episode.synopsis}</p>
                <p className="label">Text-only episode</p>
              </>
            ) : <h1>Episode not found</h1>}
          </article>
        )}
    </>
  );
}

function SignedInJournal({ auth, identity, hash, signOut }: { auth: CanonAuth; identity: string; hash: string; signOut: () => Promise<void> }) {
  const [store] = useState(() => auth.journal(identity));
  return <EpisodeJournal store={store} scope={JSON.stringify([auth.projectOrigin ?? '', identity])} hash={hash} signOut={signOut} />;
}
