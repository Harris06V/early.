import { fetchJson, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { canonicalIdFromUrl } from '../lib/ids.mjs';

// Workday rate-limits per IP; every request is paced and a 429 on search aborts the source.
const PACE_MS = 1200;
const PAGE_SIZE = 20;
const MAX_PAGES = 5;

export function parseWorkdayUrl(raw) {
  const url = new URL(raw);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments[0] && /^[a-z]{2}-[A-Z]{2}$/.test(segments[0])) segments.shift();
  const site = segments.shift();
  return { host: url.hostname, tenant: url.hostname.split('.')[0], site, rest: segments.length ? `/${segments.join('/')}` : '' };
}

/**
 * Workday tenants sit behind Cloudflare bot management: API calls must carry the cookies a
 * normal visit accumulates (__cf_bm, __cflb, session cookies), and they rotate on every
 * response. A per-host jar, seeded by loading the career site once, keeps requests valid.
 */
const jars = new Map();

function absorb(host, res) {
  const jar = jars.get(host);
  for (const header of res.headers.getSetCookie()) {
    const [pair] = header.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
  }
}

async function ensureSession(host, site) {
  if (jars.has(host)) return;
  jars.set(host, new Map());
  try {
    absorb(host, await fetch(`https://${host}/${site}`, { headers: { accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15000) }));
  } catch {
    /* the API sometimes works without a session; let the real request decide */
  }
}

async function request(host, site, path, { body, referer } = {}) {
  await ensureSession(host, site);
  const call = () =>
    fetchJson(`https://${host}${path}`, {
      method: body ? 'POST' : 'GET',
      body,
      retries: 0,
      onResponse: (res) => absorb(host, res),
      headers: {
        origin: `https://${host}`,
        referer: referer || `https://${host}/${site}`,
        'accept-language': 'en-US',
        cookie: [...jars.get(host)].map(([k, v]) => `${k}=${v}`).join('; '),
      },
    });
  try {
    return await call();
  } catch (error) {
    // The first call after a cookie rotation is often rejected; one retry with the fresh jar fixes it.
    if (error.status !== 429) throw error;
    await sleep(PACE_MS);
    return call();
  }
}

export function parsePostedOn(text, now = Date.now()) {
  const s = String(text || '').toLowerCase();
  const day = 86400000;
  if (s.includes('today')) return now;
  if (s.includes('yesterday')) return now - day;
  const m = s.match(/(\d+)\+?\s+days?/);
  return m ? now - Number(m[1]) * day : null;
}

/** "/job/Toronto-ON/Software-Intern_R1" -> "Toronto, ON" (the primary location is encoded in the path). */
export function locationFromPath(externalPath) {
  const segment = externalPath.match(/^\/job\/([^/]+)\//)?.[1];
  if (!segment) return null;
  const words = decodeURIComponent(segment).split('-').filter(Boolean);
  const last = words.at(-1);
  return /^[A-Z]{2}$/.test(last) && words.length > 1 ? `${words.slice(0, -1).join(' ')}, ${last}` : words.join(' ');
}

export async function fetchWorkdayDetail({ host, tenant, site }, externalPath) {
  const data = await request(host, site, `/wday/cxs/${tenant}/${site}${externalPath}`, { referer: `https://${host}/${site}${externalPath}` });
  const info = data.jobPostingInfo || {};
  return {
    title: info.title,
    description: htmlToText(info.jobDescription),
    locations: [info.location, ...(info.additionalLocations || [])].filter(Boolean),
    postedAt: Date.parse(info.startDate) || null,
  };
}

export async function fetchWorkday(source, ctx) {
  const target = parseWorkdayUrl(source.url);
  const { host, tenant, site } = target;
  const found = new Map();

  for (const searchText of source.queries || ['intern', 'co-op']) {
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await request(host, site, `/wday/cxs/${tenant}/${site}/jobs`, {
        body: { appliedFacets: {}, limit: PAGE_SIZE, offset: page * PAGE_SIZE, searchText },
      });
      const postings = data.jobPostings || [];
      for (const p of postings) {
        if (p.externalPath && isInternship(p.title) && isSoftwareRole(p.title)) found.set(p.externalPath, p);
      }
      await sleep(PACE_MS);
      if (postings.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= (data.total || 0)) break;
    }
  }

  let detailsBlocked = false;
  const out = [];
  for (const [externalPath, p] of found) {
    const url = `https://${host}/${site}${externalPath}`;
    const id = canonicalIdFromUrl(url) || `wd:${tenant}:${externalPath.toLowerCase()}`;
    const known = ctx.known(id);
    const listed = p.locationsText && !/^\d+ locations?$/i.test(p.locationsText) ? p.locationsText : locationFromPath(externalPath);
    const posting = {
      id,
      title: p.title,
      url,
      locations: known?.locations?.length ? known.locations : [listed].filter(Boolean),
      postedAt: known?.postedAt ?? parsePostedOn(p.postedOn),
    };
    // Full location lists and descriptions only exist on the detail endpoint; fetched once per posting.
    if (!detailsBlocked && (!known || !ctx.hasDescription(id))) {
      try {
        const detail = await fetchWorkdayDetail(target, externalPath);
        Object.assign(posting, {
          description: detail.description,
          locations: detail.locations.length ? detail.locations : posting.locations,
          postedAt: detail.postedAt ?? posting.postedAt,
        });
      } catch (error) {
        if (error.status === 429) detailsBlocked = true;
        ctx.log(`  detail failed for ${id}: ${error.message}${detailsBlocked ? ' (skipping remaining details this run)' : ''}`);
      }
      await sleep(PACE_MS);
    }
    out.push(posting);
  }
  return out;
}
