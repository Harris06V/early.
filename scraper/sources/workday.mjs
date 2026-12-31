import { fetchJson, sleep } from '../lib/http.mjs';
import { isInternship, isSeniorTitle, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { canonicalIdFromUrl } from '../lib/ids.mjs';

// Workday answers some automated requests with a bot check (HTTP 429). It strikes tenants at random rather
// than after a fixed quota, so boards are read in as few requests as possible, finished pages are kept,
// and the scanner comes back to an interrupted board later in the run instead of retrying in a burst.
const PACE_MS = 1200;
const RECHECK_MS = 4000;
const PAGE_SIZE = 20;
const MAX_PAGES = 5;
const MAX_FACET_PAGES = 10;

/**
 * Most tenants tag student roles with a facet value ("Student/Coop (Fixed Term)", "Campus",
 * "Intern (Fixed Term)", ...). Keyword search is fuzzy ("intern" also matches "Internal Audit")
 * and ranks real internships past the page cap on large boards, so the facet is the reliable path.
 */
const STUDENT_FACET = /\b(interns?|internships?|co-?ops?|students?|campus|early careers?|stagiaires?|stages?|[ée]tudiants?)\b/i;
const NON_ROLE_FACET = /locat|country|city|state|region|province|distance|remote|time/i;
/** Banks title student roles like "2027 Summer - Software Developer (4 Months)" without the word intern. */
const TERM_HINT = /\b(summer|fall|autumn|winter|spring)\b|\b\d+\s*(?:-\s*\d+\s*)?months?\b/i;

export function studentFacets(facets = []) {
  const out = [];
  for (const facet of facets) {
    const values = facet.values || [];
    if (values[0]?.facetParameter) {
      out.push(...studentFacets(values));
      continue;
    }
    if (NON_ROLE_FACET.test(facet.facetParameter)) continue;
    for (const v of values) if (STUDENT_FACET.test(v.descriptor || '')) out.push({ param: facet.facetParameter, id: v.id, label: v.descriptor });
  }
  return out;
}

/**
 * Filter that limits a board to Canada and the US. Global employers list thousands of roles abroad,
 * and skipping those pages removes most of the requests a large board needs.
 */
export function countryFilter(facets = []) {
  for (const facet of facets) {
    const values = facet.values || [];
    if (values[0]?.facetParameter) {
      const nested = countryFilter(values);
      if (Object.keys(nested).length) return nested;
    } else if (/country/i.test(facet.facetParameter)) {
      const ids = values.filter((v) => /^(canada|united states(?: of america)?)$/i.test(v.descriptor || '')).map((v) => v.id);
      if (ids.length) return { [facet.facetParameter]: ids };
    }
  }
  return {};
}

export function isWantedTitle(title, fromStudentFacet = false) {
  if (!isSoftwareRole(title)) return false;
  return isInternship(title) || (fromStudentFacet && TERM_HINT.test(title) && !isSeniorTitle(title));
}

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
    if (error.status !== 429 || error.retryAfterMs > RECHECK_MS) throw error;
    await sleep(RECHECK_MS);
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
  const pages = ctx.checkpoint?.(source.id) ?? new Map();
  let requests = 0;
  // Pages already read survive an interruption, so a second attempt resumes where the first one stopped.
  const search = async (body) => {
    const key = JSON.stringify(body);
    if (!pages.has(key)) {
      if (requests++) await sleep(PACE_MS);
      pages.set(key, await request(host, site, `/wday/cxs/${tenant}/${site}/jobs`, { body: { limit: PAGE_SIZE, ...body } }));
    }
    return pages.get(key);
  };
  const collect = (postings, fromStudentFacet) => {
    for (const p of postings) {
      if (!p.externalPath || !isWantedTitle(p.title, fromStudentFacet)) continue;
      const prev = found.get(p.externalPath);
      found.set(p.externalPath, { ...p, student: fromStudentFacet || Boolean(prev?.student) });
    }
  };

  // Workday reports `total` on the first page only; later pages say 0.
  const paginate = async (maxPages, body, fromStudentFacet, firstPage) => {
    let total = firstPage?.total || 0;
    for (let page = firstPage ? 1 : 0; page < maxPages; page++) {
      const data = await search({ ...body, offset: page * PAGE_SIZE });
      const postings = data.jobPostings || [];
      total = data.total || total;
      collect(postings, fromStudentFacet);
      if (postings.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= total) break;
    }
  };

  let interrupted = null;
  try {
    const overview = await search({ appliedFacets: {}, offset: 0, searchText: '' });
    collect(overview.jobPostings || [], false);
    const country = countryFilter(overview.facets);
    // Values of one facet are OR-ed by Workday, so several student categories cost one search.
    const student = Map.groupBy(studentFacets(overview.facets), (f) => f.param);
    for (const [param, values] of student) {
      await paginate(MAX_FACET_PAGES, { appliedFacets: { ...country, [param]: values.map((v) => v.id) }, searchText: '' }, true);
    }

    // Small unfaceted boards (e.g. Sun Life Campus) can be read in full for the
    // cost of keyword searches, including titles that only say "Student".
    if (!student.size && !source.queries && overview.total > 0 && overview.total <= 3 * PAGE_SIZE) {
      await paginate(Math.ceil(overview.total / PAGE_SIZE), { appliedFacets: {}, searchText: '' }, false, overview);
    } else {
      const queries = source.queries || (student.size ? ['intern', 'co-op'] : ['intern', 'co-op', 'student']);
      for (const searchText of queries) await paginate(student.size ? 1 : MAX_PAGES, { appliedFacets: country, searchText }, false);
    }
  } catch (error) {
    if (error.status !== 429) throw error;
    interrupted = error;
  }
  let detailsBlocked = Boolean(interrupted);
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
      internHint: p.student,
      locations: known?.locations?.length ? known.locations : [listed].filter(Boolean),
      postedAt: known?.postedFrom === 'feed' ? parsePostedOn(p.postedOn) : known?.postedAt ?? parsePostedOn(p.postedOn),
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
  if (interrupted) throw Object.assign(interrupted, { partial: out });
  return out;
}
