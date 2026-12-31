import { classifyLocations, inCanada } from './location.mjs';
import { sourceId } from '../sources/index.mjs';

const DAY = 86400000;
/** Boards no feed has linked to for this long are dropped. */
const KEEP_DAYS = 400;
/** A deleted board is left alone for this long, even if old listings still link to it. */
const GONE_DAYS = 30;
/** Boards that have only listed roles outside Ontario are checked less often. */
const ELSEWHERE_MINUTES = 55;

const ONTARIO = new Set(['gta', 'ontario', 'remote_ca']);
const SLUG = /^[a-z0-9][a-z0-9 ._&-]{0,80}$/i;

/** Maps a job link to the public board it came from, or null when that system has no board API we use. */
export function boardFromUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  let path;
  try {
    path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const board = (ats, slug) => (slug && SLUG.test(slug) ? { ats, slug } : null);
  if (host.endsWith('greenhouse.io')) return path[0] === 'embed' ? board('greenhouse', url.searchParams.get('for')) : path.includes('jobs') ? board('greenhouse', path[0]) : null;
  if (host === 'jobs.lever.co') return board('lever', path[0]);
  if (host === 'jobs.ashbyhq.com') return board('ashby', path[0]);
  if (host === 'jobs.smartrecruiters.com') return board('smartrecruiters', path[0]);
  if (host === 'apply.workable.com' && path[1] === 'j') return board('workable', path[0]);
  if (host.endsWith('.bamboohr.com') && path[0] === 'careers') return board('bamboohr', host.split('.')[0]);
  if (host === 'ats.rippling.com') return board('rippling', /^[a-z]{2}(-[a-z]{2})?$/i.test(path[0]) ? path[1] : path[0]);
  const site = path[path.indexOf('sites') + 1];
  if (host.endsWith('.oraclecloud.com') && path.includes('sites') && /^[\w-]+$/.test(site || '')) {
    return { ats: 'oracle', url: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}` };
  }
  return null;
}

/**
 * Learns the boards of employers that have listed Canadian roles from links in community feeds,
 * so their later postings are found at the source.
 * boards (persisted): id -> { ats, slug | url, company, ontario, listedAt, goneAt }
 */
export function learnBoards(boards, listings, { companies, configured, now = Date.now() }) {
  const known = new Set([...configured].map((id) => id.toLowerCase()));
  const byLower = new Map(Object.keys(boards).map((id) => [id.toLowerCase(), id]));
  for (const l of listings) {
    const board = boardFromUrl(l.url);
    if (!board || !l.company || (l.postedAt && now - l.postedAt > KEEP_DAYS * DAY)) continue;
    const id = sourceId(board);
    if (known.has(id.toLowerCase())) continue;
    const existing = boards[byLower.get(id.toLowerCase())];
    const regions = classifyLocations(l.locations || []);
    if (!inCanada(regions)) continue;
    const ontario = regions.some((r) => ONTARIO.has(r));
    const listedAt = l.postedAt || now;
    if (existing) {
      existing.ontario ||= ontario;
      existing.listedAt = Math.max(existing.listedAt, listedAt);
      continue;
    }
    boards[id] = { ...board, company: companies.resolve(l.company).name, ontario, listedAt };
    byLower.set(id.toLowerCase(), id);
  }
  for (const [id, b] of Object.entries(boards)) {
    if (known.has(id.toLowerCase()) || now - b.listedAt > KEEP_DAYS * DAY) delete boards[id];
    else if (b.goneAt && now - b.goneAt > GONE_DAYS * DAY) delete b.goneAt;
  }
  return boards;
}

/** Learned boards to poll, Ontario employers first. */
export function learnedSources(boards) {
  return Object.values(boards)
    .filter((b) => !b.goneAt)
    .sort((a, b) => Number(b.ontario) - Number(a.ontario))
    .map(({ ats, slug, url, company, ontario }) => ({ ats, slug, url, company, auto: true, canadaOnly: true, ...(ontario ? {} : { everyMinutes: ELSEWHERE_MINUTES }) }));
}
