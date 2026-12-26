import { fetchText, HttpError, sleep } from '../lib/http.mjs';
import { decodeEntities } from '../lib/text.mjs';

// LinkedIn's logged-out job search (the endpoint behind linkedin.com/jobs for guests).
// It throttles after a few dozen requests per IP, so searches are few, small, and ordered by value.
const ENDPOINT = 'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PACE_MS = 3000;
const PAGES = 3;
const PAGE_SIZE = 10;
const PAST_WEEK = 'r604800';

const SEARCHES = [
  { keywords: 'software intern', location: 'Greater Toronto Area, Canada' },
  { keywords: 'developer co-op', location: 'Toronto, Ontario, Canada' },
  { keywords: 'software intern', location: 'Canada' },
  { keywords: 'software co-op', location: 'Canada' },
  { keywords: 'developer intern', location: 'Canada' },
  { keywords: 'machine learning intern', location: 'Canada' },
  { keywords: 'data engineer intern', location: 'Canada' },
];

/** Staffing agencies and job aggregators repost other companies' roles under their own name. */
const REPOSTERS = /\b(jobs via|dice|lensa|jobright|jooble|talent\.com|ziprecruiter|indeed|glassdoor|simplify|hiring cafe|ripplematch|wayup|handshake|careerbeacon|recruit\w*|staffing|outlier|dataannotation|mercor|alignerr|micro1|turing)\b/i;

const text = (html) => decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export function parseCards(html) {
  return html
    .split(/<li>/)
    .slice(1)
    .map((card) => {
      const jobId = card.match(/urn:li:jobPosting:(\d+)/)?.[1];
      if (!jobId) return null;
      const date = card.match(/<time[^>]*datetime="(\d{4}-\d{2}-\d{2})"/)?.[1];
      return {
        jobId,
        title: text(card.match(/class="base-search-card__title"[^>]*>([\s\S]*?)<\/h3>/)?.[1]),
        company: text(card.match(/class="base-search-card__subtitle"[^>]*>([\s\S]*?)<\/h4>/)?.[1]),
        location: text(card.match(/class="job-search-card__location"[^>]*>([\s\S]*?)<\/span>/)?.[1]),
        postedAt: date ? Date.parse(`${date}T12:00:00Z`) : null,
      };
    })
    .filter((c) => c?.title && c.company);
}

export async function fetchLinkedIn(source, ctx) {
  const found = new Map();
  let requests = 0;
  outer: for (const search of source.searches || SEARCHES) {
    for (let page = 0; page < PAGES; page++) {
      const params = new URLSearchParams({ ...search, f_TPR: PAST_WEEK, sortBy: 'DD', start: String(page * PAGE_SIZE) });
      let html;
      try {
        if (requests++) await sleep(PACE_MS);
        html = await fetchText(`${ENDPOINT}?${params}`, { retries: 1, headers: { 'user-agent': BROWSER_UA, 'accept-language': 'en-US,en;q=0.9' } });
      } catch (error) {
        // Partial results are still useful; only a throttle before anything arrived fails the source.
        if (error instanceof HttpError && error.status === 429 && found.size) {
          ctx.log(`  linkedin throttled after ${requests - 1} requests; keeping ${found.size} results`);
          break outer;
        }
        throw error;
      }
      const cards = parseCards(html);
      for (const c of cards) if (!REPOSTERS.test(c.company)) found.set(c.jobId, c);
      if (cards.length < PAGE_SIZE) break;
    }
  }

  return [...found.values()].map((c) => ({
    id: `li:${c.jobId}`,
    company: c.company,
    title: c.title,
    url: `https://www.linkedin.com/jobs/view/${c.jobId}/`,
    locations: [c.location].filter(Boolean),
    postedAt: c.postedAt,
  }));
}
