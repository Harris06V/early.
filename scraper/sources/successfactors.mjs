import { fetchText, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { decodeEntities, htmlToText } from '../lib/text.mjs';

// SAP SuccessFactors "career site builder" boards (jobs.scotiabank.com, jobs.rogers.com, ...).
// They have no JSON API; the server-rendered search page is stable across tenants.
const PACE_MS = 700;
const PAGE_SIZE = 25;
const MAX_PAGES = 4;

const clean = (html) => decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "Toronto, ON, CA, M5H 1H1" -> "Toronto, ON, Canada" */
export function cleanLocation(raw) {
  return clean(raw)
    .replace(/,\s*(?:[A-Z]\d[A-Z]\s?\d[A-Z]\d|\d{5}(?:-\d{4})?)$/i, '')
    .replace(/,\s*CA$/, ', Canada')
    .replace(/,\s*US$/, ', USA');
}

export function parseSearchPage(html, origin) {
  const total = Number(html.match(/paginationLabel[\s\S]*?of\s*<b>(\d+)<\/b>/)?.[1] || 0);
  const rows = [];
  for (const [row] of html.matchAll(/<tr class="data-row"[\s\S]*?<\/tr>/g)) {
    const link = row.match(/<a href="([^"]*\/job\/[^"]+)" class="jobTitle-link"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const path = decodeEntities(link[1]);
    const reqId = path.match(/\/(\d+)\/?$/)?.[1];
    if (!reqId) continue;
    rows.push({
      reqId,
      url: new URL(path, origin).toString(),
      title: clean(link[2]),
      location: cleanLocation(row.match(/<span class="jobLocation">([\s\S]*?)<\/span>/)?.[1]),
      date: Date.parse(clean(row.match(/<span class="jobDate">([\s\S]*?)<\/span>/)?.[1])) || null,
    });
  }
  return { total, rows };
}

export function parseJobPage(html) {
  const start = html.indexOf('class="jobdescription"');
  let description = '';
  if (start >= 0) {
    const body = html.slice(html.indexOf('>', start) + 1);
    const ends = ['<p class="job-location"', 'class="applylink', 'class="job-apply'].map((m) => body.indexOf(m)).filter((i) => i > 0);
    description = htmlToText(body.slice(0, ends.length ? Math.min(...ends) : 20000));
  }
  const posted = html.match(/itemprop="datePosted" content="([^"]+)"/)?.[1];
  return { description, postedAt: posted ? Date.parse(posted) || null : null };
}

export async function fetchSuccessFactors(source, ctx) {
  const origin = new URL(source.url).origin;
  const host = new URL(origin).hostname;
  const found = new Map();

  for (const q of source.queries || ['co-op', 'internship', 'intern', 'student']) {
    for (let page = 0; page < MAX_PAGES; page++) {
      const html = await fetchText(`${origin}/search/?q=${encodeURIComponent(q)}&sortColumn=referencedate&sortDirection=desc&startrow=${page * PAGE_SIZE}`);
      const { total, rows } = parseSearchPage(html, origin);
      for (const r of rows) if (isInternship(r.title) && isSoftwareRole(r.title)) found.set(r.reqId, r);
      await sleep(PACE_MS);
      if (rows.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= total) break;
    }
  }

  const out = [];
  for (const r of found.values()) {
    const id = `sf:${host}:${r.reqId}`;
    const posting = { id, title: r.title, url: r.url, locations: [r.location].filter(Boolean), postedAt: ctx.known(id)?.postedAt ?? r.date };
    if (!ctx.hasDescription(id)) {
      try {
        const detail = parseJobPage(await fetchText(r.url, { retries: 1 }));
        posting.description = detail.description || undefined;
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
