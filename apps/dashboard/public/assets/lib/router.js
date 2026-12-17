// Hash router: "#/settings/security?x=1" -> { path: "/settings/security", segments: ["settings","security"], query }
export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return { path, segments: path.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(queryPart)) };
}
export const navigate = (path) => { if (window.location.hash !== `#${path}`) window.location.hash = path; else window.dispatchEvent(new HashChangeEvent('hashchange')); };
export const onRoute = (fn) => window.addEventListener('hashchange', fn);
