import { fetchText, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { decodeEntities, htmlToText } from '../lib/text.mjs';

// SAP SuccessFactors "career site builder" boards (jobs.scotiabank.com, jobs.rogers.com, ...).
// Classic boards render tables or tiles. Unify boards publish a full RSS sitemap.
const PACE_MS = 700;
const MAX_PAGES = 40;

const clean = (html) => decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "Toronto, ON, CA, M5H 1H1" -> "Toronto, ON, Canada" */
export function cleanLocation(raw) {
  return clean(raw)
    .replace(/,\s*(?:[A-Z]\d[A-Z]\s?\d[A-Z]\d|\d{5}(?:-\d{4})?)$/i, '')
    .replace(/,\s*CA$/, ', Canada')
    .replace(/,\s*US$/, ', USA');
}

function parseDate(raw, html) {
  const value = clean(raw);
  const numeric = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!numeric) return Date.parse(value) || null;
  const [, a, b, year] = numeric;
  const [day, month] = /lang="en-GB"/i.test(html) ? [a, b] : [b, a];
  const date = new Date(Date.UTC(year.length === 2 ? 2000 + Number(year) : Number(year), month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day) ? date.getTime() : null;
}

export function parseSearchPage(html, origin) {
  const label = html.match(/(?:paginationLabel|tile-search-results-label)"[^>]*>([\s\S]*?)<\/span>/)?.[1];
  const total = Number(clean(label).match(/\bof\s+([\d,]+)/i)?.[1].replaceAll(',', '') || 0);
  const rows = [];
  for (const [row] of html.matchAll(/<tr class="data-row"[\s\S]*?<\/tr>|<li class="job-tile\b[^>]*>[\s\S]*?<\/li>/g)) {
    const link = row.match(/<a\b(?=[^>]*class="jobTitle-link\b)[^>]*href="([^"]*\/job\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const path = decodeEntities(link[1]);
    const reqId = path.match(/\/(\d+)\/?(?:\?.*)?$/)?.[1];
    if (!reqId) continue;
    const tile = Object.fromEntries([...row.matchAll(/-desktop-section-(\w+)-value">([\s\S]*?)<\/div>/g)].map(([, k, v]) => [k, clean(v)]));
    const location = tile.location || tile.multilocation || [tile.city, tile.state, tile.country].filter(Boolean).join(', ');
    rows.push({
      reqId,
      url: new URL(path, origin).toString(),
      title: clean(link[2]),
      location: cleanLocation(location || row.match(/<span class="jobLocation">([\s\S]*?)<\/span>/)?.[1]),
      date: parseDate(tile.date || row.match(/<span class="jobDate\b[^"]*">([\s\S]*?)<\/span>/)?.[1], html),
    });
  }
  return { total, rows };
}

/** First letter of a Canadian postal code -> province. */
const PROVINCES = { A: 'NL', B: 'NS', C: 'PE', E: 'NB', G: 'QC', H: 'QC', J: 'QC', K: 'ON', L: 'ON', M: 'ON', N: 'ON', P: 'ON', R: 'MB', S: 'SK', T: 'AB', V: 'BC', Y: 'YT' };

/**
 * Some Unify sites publish only links, like /job/Mississauga-Software-Intern-ON-L5S-1W1/1458168933/.
 * The link is enough to spot candidates; the job page supplies the real title.
 */
export function* linkSitemapJobs(xml, origin) {
  for (const [, loc] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = decodeEntities(loc);
    let slug;
    try {
      slug = decodeURIComponent(url.match(/\/job\/([^/]+)\/\d+\/?$/)?.[1] || '');
    } catch {
      continue;
    }
    if (!slug || !url.startsWith(`${origin}/`)) continue;
    const city = slug.split('-')[0];
    const postal = slug.match(/-([A-Z])\d[A-Z](?:-\d[A-Z]\d)?$/)?.[1];
    const state = slug.match(/-([A-Z]{2})-\d{5}$/)?.[1];
    const location = PROVINCES[postal] ? `${city}, ${PROVINCES[postal]}, Canada` : state ? `${city}, ${state}, USA` : null;
    if (location) yield { reqId: url.match(/\/(\d+)\/?$/)[1], url, title: slug.replaceAll('-', ' '), location, fromLink: true };
  }
}

export function* sitemapJobs(xml, origin) {
  if (xml.includes('<urlset')) return yield* linkSitemapJobs(xml, origin);
  if (!xml.includes('<rss ')) throw new Error('Expected a SuccessFactors RSS sitemap');
  for (const [item] of xml.matchAll(/<item>[\s\S]*?<\/item>/g)) {
    const reqId = item.match(/<g:id>(\d+)<\/g:id>/)?.[1];
    const url = decodeEntities(item.match(/<link>([^<]+)<\/link>/)?.[1]);
    if (!reqId || !url.startsWith(`${origin}/`)) continue;
    const location = clean(item.match(/<g:location>(.*?)<\/g:location>/)?.[1]);
    const title = clean(item.match(/<title>(.*?)<\/title>/)?.[1]);
    const suffix = ` (${location})`;
    yield {
      reqId, url, location: cleanLocation(location),
      title: title.endsWith(suffix) ? title.slice(0, -suffix.length) : title,
      description: item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/)?.[1],
    };
  }
}

export function parseJobPage(html) {
  const start = html.indexOf('class="jobdescription"');
  let description = '';
  if (start >= 0) {
    const body = html.slice(html.indexOf('>', start) + 1);
    const ends = ['<p class="job-location"', 'class="applylink', 'class="job-apply'].map((m) => body.indexOf(m)).filter((i) => i > 0);
    description = htmlToText(body.slice(0, ends.length ? Math.min(...ends) : 20000));
  }
  const unify = html.indexOf('itemprop="description"');
  if (!description && unify >= 0) {
    const body = html.slice(html.indexOf('>', unify) + 1);
    const end = body.search(/<(?:div|section)[^>]*class="[^"]*(?:applyBtn|jobTokens|similarJobs)|<footer\b/i);
    description = htmlToText(body.slice(0, end > 0 ? end : 20000));
  }
  const title = clean(html.match(/itemprop="title"[^>]*>([\s\S]*?)<\/span>/)?.[1] || html.match(/property="og:title" content="([^"]+)"/)?.[1]);
  const posted = html.match(/itemprop="datePosted" content="([^"]+)"/)?.[1]
    || html.match(/Posting Start Date:\s*<\/span>\s*<span[^>]*>([^<]+)/i)?.[1]
    // Newer pages show the posting date without a label, ahead of any closing date.
    || (unify >= 0 ? html.match(/>\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\s*</)?.[1] : undefined);
  const locations = [...html.matchAll(/itemprop="addressLocality" content="([^"]+)"><meta itemprop="addressRegion" content="([^"]+)"><meta itemprop="addressCountry" content="([^"]+)"/g)]
    .map(([, city, state, country]) => cleanLocation(`${city}, ${state}, ${country}`));
  return { title, description, postedAt: parseDate(posted, html), locations };
}

export async function fetchSuccessFactors(source, ctx) {
  const origin = new URL(source.url).origin;
  const host = new URL(origin).hostname;
  const found = new Map();

  const collect = (rows) => {
    for (const r of rows) if (isInternship(r.title) && isSoftwareRole(r.title)) found.set(r.reqId, r);
  };
  searches: for (const q of source.queries || ['co-op', 'internship', 'intern', 'student', 'coop']) {
    let offset = 0;
    const seen = new Set();
    for (let page = 0; page < (source.maxPages ?? MAX_PAGES); page++) {
      const params = new URLSearchParams({ q, sortColumn: 'referencedate', sortDirection: 'desc', startrow: offset });
      if (source.location) params.set('locationsearch', source.location);
      const html = await fetchText(`${origin}/search/?${params}`);
      if (html.includes('xweb/rmk-jobs-search')) {
        await sleep(PACE_MS);
        collect(sitemapJobs(await fetchText(`${origin}/sitemap.xml`), origin));
        await sleep(PACE_MS);
        break searches;
      }
      const { total, rows } = parseSearchPage(html, origin);
      collect(rows);
      await sleep(PACE_MS);
      if (!rows.length || seen.has(rows[0].reqId)) break;
      seen.add(rows[0].reqId);
      offset += rows.length;
      if (total ? offset >= total : !html.includes(`startrow=${offset}`)) break;
    }
  }

  const out = [];
  for (const r of found.values()) {
    const id = `sf:${host}:${r.reqId}`;
    const known = ctx.known(id);
    const text = htmlToText(r.description);
    const offices = text.match(/All Available Locations:[ \t]*([^\r\n]+)/i)?.[1];
    const locations = offices ? offices.split(';').map((s) => s.trim()).filter(Boolean)
      : known?.primary === 'successfactors' && known.locations?.length ? known.locations : [r.location].filter(Boolean);
    const posting = { id, title: r.fromLink ? known?.title : r.title, url: r.url, locations, postedAt: r.date ?? (known?.primary === 'successfactors' ? known.postedAt : null) };
    const needsDescription = !ctx.hasDescription(id);
    if (needsDescription) posting.description = text || undefined;
    if ((needsDescription && !posting.description) || !posting.postedAt || !posting.title) {
      try {
        const detail = parseJobPage(await fetchText(r.url, { retries: 1 }));
        if (detail.locations.length) posting.locations = detail.locations;
        posting.description ||= detail.description || undefined;
        posting.title ||= detail.title;
        posting.postedAt = detail.postedAt ?? posting.postedAt;
      } catch (error) {
        ctx.log(`  detail failed for ${id}: ${error.message}`);
      }
      await sleep(PACE_MS);
    }
    out.push(posting);
  }
  return out;
}
