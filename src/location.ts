export const resetRoute = '#/reset-password';
export const requestRoute = '#/forgot-password';
const callbackKeys = ['code', 'flow_id', 'token_hash', 'access_token', 'refresh_token', 'provider_token', 'error', 'error_code', 'error_description'];

export function createLocationStore() {
  let address = '';
  let revision = 0;
  function capture() {
    const url = new URL(window.location.href);
    const [hash, ...rest] = url.hash.split('?');
    const params = new URLSearchParams(rest.length ? rest.join('?') : hash.slice(1));
    const isCallback = hash === resetRoute || [url.searchParams, params].some((set) =>
      set.get('type') === 'recovery' || callbackKeys.some((key) => set.has(key)));
    const token = params.get('token_hash');
    const recoveryToken = hash === resetRoute && !url.search && [...params.keys()].length === 2 &&
      params.get('type') === 'recovery' && token?.trim() ? token : null;
    if (isCallback && (url.pathname !== '/' || url.search || url.hash !== resetRoute)) {
      window.history.replaceState(null, '', `/${resetRoute}`);
    }
    address = window.location.href;
    return { hash: isCallback ? resetRoute : hash, recoveryToken, revision: ++revision };
  }
  let snapshot = capture();
  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      function changed() {
        if (window.location.href === address) return;
        snapshot = capture();
        notify();
      }
      window.addEventListener('hashchange', changed);
      window.addEventListener('popstate', changed);
      changed();
      return () => {
        window.removeEventListener('hashchange', changed);
        window.removeEventListener('popstate', changed);
      };
    },
  };
}
