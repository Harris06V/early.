import { fetchJson, sleep } from '../lib/http.mjs';
import { canonicalIdFromUrl } from '../lib/ids.mjs';

// The public search returns ten results per page even when asked for more.
export async function fetchEightfold({ slug, queries = ['intern', 'co-op'] }) {
  const origin = slug === 'microsoft' ? 'https://apply.careers.microsoft.com' : `https://${slug}.eightfold.ai`;
  const found = new Map();
  let requests = 0;
  for (const query of queries) {
    let start = 0;
    for (let page = 0; page < 8; page++) {
      if (requests++) await sleep(600);
      const params = new URLSearchParams({ domain: `${slug}.com`, query, location: 'Canada', start });
      const { data } = await fetchJson(`${origin}/api/pcsx/search?${params}`);
      if (!Array.isArray(data?.positions) || !Number.isFinite(data.count)) throw new Error('Invalid Eightfold results');
      for (const p of data.positions) {
        if (!p.id || !p.name) continue;
        const url = `${origin}/careers/job/${p.id}`;
        const postedAt = Number(p.postedTs) * 1000 || null;
        found.set(p.id, {
          id: canonicalIdFromUrl(url), url, title: p.name,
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
