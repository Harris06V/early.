import { fetchJson, sleep } from '../lib/http.mjs';
import { canonicalIdFromUrl } from '../lib/ids.mjs';

// Eightfold refuses a client after roughly eight quick requests to one employer.
const PACE_MS = 3000;

// The public search returns ten results per page even when asked for more.
export async function fetchEightfold({ id, slug, queries = ['intern', 'co-op'] }, ctx = {}) {
  const origin = slug === 'microsoft' ? 'https://apply.careers.microsoft.com' : `https://${slug}.eightfold.ai`;
  const found = new Map();
  const pages = ctx.checkpoint?.(id) ?? new Map();
  let requests = 0;
  for (const query of queries) {
    let start = 0;
    for (let page = 0; page < 8; page++) {
      const url = `${origin}/api/pcsx/search?${new URLSearchParams({ domain: `${slug}.com`, query, location: 'Canada', start })}`;
      if (!pages.has(url)) {
        if (requests++) await sleep(PACE_MS);
        try {
          pages.set(url, await fetchJson(url));
        } catch (error) {
          if (error.status === 429) error.partial = [...found.values()];
          throw error;
        }
      }
      const { data } = pages.get(url);
      if (!Array.isArray(data?.positions) || !Number.isFinite(data.count)) throw new Error('Invalid Eightfold results');
      for (const p of data.positions) {
        if (!p.id || !p.name) continue;
        const jobUrl = `${origin}/careers/job/${p.id}`;
        const postedAt = Number(p.postedTs) * 1000 || null;
        found.set(p.id, {
          id: canonicalIdFromUrl(jobUrl), url: jobUrl, title: p.name,
          locations: p.locations?.length ? p.locations : p.standardizedLocations,
          postedAt, postedPrecise: Boolean(postedAt && postedAt % 86400000),
        });
      }
      start += data.positions.length;
      if (start >= data.count || !data.positions.length) break;
    }
  }
  return [...found.values()];
}
