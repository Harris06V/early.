import { state } from './store.js';

/**
 * The scraper publishes to the `data` branch. On GitHub Pages we read it straight from
 * raw.githubusercontent.com (CORS-enabled, ~5 min CDN cache), so new data never needs a redeploy.
 * Locally (npm run dev) it's served from ./data.
 */
export function publicDataBase(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.href);
    if (url.username || url.password || url.search || url.hash) return '';
    if (url.origin !== location.origin && url.origin !== 'https://raw.githubusercontent.com') return '';
    return url.href.replace(/\/$/, '');
  } catch { return ''; }
}

export function dataBase() {
  const override = publicDataBase(state.settings.dataUrl || document.querySelector('meta[name="early-data"]')?.content);
  if (override) return override;
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (m) {
    const first = location.pathname.split('/').filter(Boolean)[0];
    const repo = first || `${m[1]}.github.io`;
    return `https://raw.githubusercontent.com/${m[1]}/${repo}/data`;
  }
  return './data';
}

const publicRequest = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' };

export function repoInfo() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (!m) return null;
  const repo = location.pathname.split('/').filter(Boolean)[0] || `${m[1]}.github.io`;
  return { owner: m[1], repo };
}

let etag = null;

export async function fetchJobs({ force = false } = {}) {
  // Bucketed cache-buster: at most one fresh fetch per minute per client.
  const bucket = Math.floor(Date.now() / 60000);
  const res = await fetch(`${dataBase()}/jobs.json?t=${bucket}`, { ...publicRequest, cache: force ? 'reload' : 'default' });
  if (!res.ok) throw new Error(`Could not load jobs (${res.status})`);
  const tag = res.headers.get('etag');
  const changed = !etag || tag !== etag;
  etag = tag;
  return { data: await res.json(), changed };
}

const descCache = new Map();

export function loadDescription(id) {
  if (!descCache.has(id)) {
    const file = id.replace(/[^a-z0-9_-]+/gi, '_');
    descCache.set(
      id,
      fetch(`${dataBase()}/desc/${file}.json`, publicRequest)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.text || null)
        .catch(() => null),
    );
  }
  return descCache.get(id);
}
