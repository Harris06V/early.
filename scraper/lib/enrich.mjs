import { fetchJson, sleep } from './http.mjs';
import { htmlToText } from './text.mjs';
import { leverDescription } from '../sources/lever.mjs';
import { fetchAshbyBoard } from '../sources/ashby.mjs';
import { fetchWorkdayDetail, parseWorkdayUrl } from '../sources/workday.mjs';

/**
 * Aggregator listings carry only a link. When that link points at a public ATS we can
 * fetch the full description from the same public API the company's board uses.
 */
export function createEnricher(log, companySources = []) {
  const ashbyBoards = new Map();
  const ghSlugs = new Map(companySources.filter((s) => s.ats === 'greenhouse').map((s) => [s.company, s.slug]));
  let workdayBlocked = false;

  return async function enrich(job) {
    let url;
    try {
      url = new URL(job.url);
    } catch {
      return null;
    }
    const [kind, ref] = [job.id.split(':')[0], job.id.split(':').slice(1).join(':')];
    let m;
    try {
      if (kind === 'gh') {
        // Boards on company domains (…?gh_jid=123) don't name the board; fall back to the configured slug.
        m = url.hostname.endsWith('greenhouse.io') && url.pathname.match(/^\/([^/]+)\/jobs\/\d+/);
        const board = m ? m[1] : ghSlugs.get(job.company);
        if (!board) return null;
        const detail = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${ref}`, { retries: 1 });
        return htmlToText(detail.content);
      }
      if (kind === 'lever' && (m = url.pathname.match(/^\/([^/]+)\//))) {
        return leverDescription(await fetchJson(`https://api.lever.co/v0/postings/${m[1]}/${ref}`, { retries: 1 }));
      }
      if (kind === 'ashby' && (m = url.pathname.match(/^\/([^/]+)\//))) {
        const slug = decodeURIComponent(m[1]);
        if (!ashbyBoards.has(slug)) ashbyBoards.set(slug, fetchAshbyBoard(slug).catch(() => []));
        const posting = (await ashbyBoards.get(slug)).find((j) => j.id === ref);
        return posting ? posting.descriptionPlain || htmlToText(posting.descriptionHtml) : null;
      }
      if (kind === 'wd' && !workdayBlocked) {
        const target = parseWorkdayUrl(job.url);
        if (!target.rest.startsWith('/job/')) return null;
        await sleep(1200);
        return (await fetchWorkdayDetail(target, target.rest)).description;
      }
    } catch (error) {
      if (error.status === 429 && kind === 'wd') workdayBlocked = true;
      log(`  enrich failed for ${job.id}: ${error.message}`);
    }
    return null;
  };
}
