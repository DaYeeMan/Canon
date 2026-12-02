import { useSyncExternalStore } from 'react';

const season = 'Small Hours';
const seasonLink = '#/';
const episodeRoot = '#/episode/';
const episodes = [
  { id: 'long-way-home', title: 'The Long Way Home', synopsis: 'A late train and a walk across town.' },
  { id: 'a-quiet-sunday', title: 'A Quiet Sunday', synopsis: 'Coffee, rain, and nowhere to be.' },
  { id: 'blue-hour', title: 'Blue Hour', synopsis: 'The first evening warm enough to sit outside.' },
];

function subscribe(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

function getHash() {
  return window.location.hash;
}

export default function App() {
  const hash = useSyncExternalStore(subscribe, getHash);
  const showSeason = hash === '' || hash === seasonLink;
  const episode = hash.startsWith(episodeRoot)
    ? episodes.find(({ id }) => episodeRoot + id === hash)
    : undefined;

  return (
    <>
      <header className="page-header">
        <div className="wrap header-content">
          <a href={seasonLink} className="brand" aria-label="Canon season home">Canon</a>
          <span>Synthetic data only</span>
        </div>
      </header>
      <main className="wrap">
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
      </main>
    </>
  );
}
