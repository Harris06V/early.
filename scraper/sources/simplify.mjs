import { fetchJson } from '../lib/http.mjs';
import { canonicalIdFromUrl, cleanUrl } from '../lib/ids.mjs';

// Community-maintained feed (SimplifyJobs). The repo is renamed each season and GitHub
// redirects old names, so both URLs resolve; the first that works wins.
const FEEDS = [
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json',
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json',
];

export async function fetchSimplify(source, ctx) {
  let listings;
  let lastError;
  for (const url of source.feeds || FEEDS) {
    try {
      listings = await fetchJson(url, { timeoutMs: 60000 });
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!listings) throw lastError;

  // Expired listings still name employers that hire interns, so the whole history is useful for finding boards.
  ctx.observe?.(listings.map((l) => ({ url: l.url, company: l.company_name, locations: l.locations, postedAt: l.date_posted ? l.date_posted * 1000 : null })));

  const cutoff = Date.now() - ctx.prefs.simplifyMaxAgeDays * 86400000;
  return listings
    .filter((l) => l.active && l.is_visible !== false && l.date_posted * 1000 >= cutoff)
    .map((l) => {
      const url = cleanUrl(l.url);
      return {
        id: canonicalIdFromUrl(url) || `simplify:${l.id}`,
        company: l.company_name,
        title: l.title,
        url,
        internHint: true,
        hint: l.category,
        degrees: l.degrees || [],
        locations: l.locations || [],
        terms: (l.terms || []).filter((t) => t && t !== 'N/A'),
        postedAt: l.date_posted ? l.date_posted * 1000 : null,
        postedPrecise: true,
      };
    });
}
