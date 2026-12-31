import { fetchJson, fetchText, sleep } from './http.mjs';
import { htmlToText } from './text.mjs';
import { jobPostingFromHtml, parsePostedDate } from './jsonld.mjs';
import { normalizePay } from './pay.mjs';
import { leverDescription, leverPay } from '../sources/lever.mjs';
import { ashbyPosting, fetchAshbyBoard } from '../sources/ashby.mjs';
import { fetchWorkdayDetail, parseWorkdayUrl } from '../sources/workday.mjs';
import { fetchOracleDetail, parseOracleUrl } from '../sources/oracle.mjs';
import { fetchWorkableDetail } from '../sources/workable.mjs';
import { fetchBambooDetail } from '../sources/bamboohr.mjs';
import { fetchRipplingDetail } from '../sources/rippling.mjs';
import { fetchSmartRecruitersDetail } from '../sources/smartrecruiters.mjs';

/** Sites that refuse automated readers. Their postings keep a link and the feed's date. */
const CLOSED_HOSTS = /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|tesla\.com|ibm\.com|keysight\.com|adp\.com)$/i;
const isWorkday = (host) => host.endsWith('.myworkdayjobs.com');
const isEightfold = (host) => host.endsWith('.eightfold.ai') || host === 'apply.careers.microsoft.com';
const HOUR = 3600000;

/** UKG and Dayforce render their posting as a JSON object inside the page. */
export function embeddedPosting(html) {
  const ukg = html.match(/CandidateOpportunityDetail\((\{[\s\S]*?\})\);/)?.[1];
  const next = !ukg && html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  try {
    if (ukg) {
      const d = JSON.parse(ukg);
      const range = (min, max, period) => normalizePay({ min, max, currency: d.CompensationCurrencyCode || d.PayRangeCurrencyCode, period });
      return {
        description: htmlToText(d.Description),
        ...parsePostedDate(d.PostedDate),
        pay: range(d.CompensationHourlyMinimum, d.CompensationHourlyMaximum, 'hour') ||
          range(d.CompensationAnnualMinimum, d.CompensationAnnualMaximum, 'year') ||
          range(d.PayRange?.PayRangeMinimum, d.PayRange?.PayRangeMaximum, null),
      };
    }
    const d = next && JSON.parse(next).props?.pageProps?.jobData;
    if (d?.jobPostingContent) {
      const c = d.jobPostingContent;
      return {
        description: [c.jobDescriptionHeader, c.jobDescription, c.jobDescriptionFooter].map(htmlToText).filter(Boolean).join('\n\n'),
        ...parsePostedDate(d.postingStartTimestampUTC),
      };
    }
  } catch {
    /* the page changed; fall back to structured data */
  }
  return null;
}

/**
 * Feed listings carry only a link. This reads the description, employer posting date and pay from the
 * public API or structured data behind that link. Returns null when the link has nothing usable.
 */
export function createEnricher(companySources = []) {
  const ashbyBoards = new Map();
  const ghSlugs = new Map(companySources.filter((s) => s.ats === 'greenhouse').map((s) => [s.company, s.slug]));

  return async function enrich(job) {
    const url = new URL(job.url);
    const host = url.hostname.toLowerCase();
    const [first, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const [kind, ...refParts] = job.id.split(':');
    const ref = refParts.join(':');

    if (kind === 'gh') {
      // Boards on company domains (…?gh_jid=123) don't name the board; fall back to the configured slug.
      const board = host.endsWith('greenhouse.io') && rest[0] === 'jobs' ? first : ghSlugs.get(job.company);
      if (board) {
        const d = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${ref}`, { retries: 1 });
        return { description: htmlToText(d.content), postedAt: Date.parse(d.first_published) || null, postedPrecise: true };
      }
    }
    if (kind === 'lever' && host === 'jobs.lever.co') {
      const p = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(first)}/${ref}`, { retries: 1 });
      return { description: leverDescription(p), pay: leverPay(p) };
    }
    if (kind === 'ashby' && host === 'jobs.ashbyhq.com') {
      if (!ashbyBoards.has(first)) ashbyBoards.set(first, fetchAshbyBoard(first));
      const posting = (await ashbyBoards.get(first)).find((j) => j.id === ref);
      return posting ? ashbyPosting(posting) : null;
    }
    if (isWorkday(host)) {
      const target = parseWorkdayUrl(job.url);
      return target.rest.startsWith('/job/') ? fetchWorkdayDetail(target, target.rest) : null;
    }
    if (kind === 'sr' && host === 'jobs.smartrecruiters.com') return fetchSmartRecruitersDetail(first, ref);
    if (host.endsWith('.oraclecloud.com')) {
      const target = parseOracleUrl(job.url);
      return target.jobId ? fetchOracleDetail(target) : null;
    }
    if (host === 'apply.workable.com' && rest[0] === 'j') return fetchWorkableDetail(first, rest[1]);
    if (host.endsWith('.bamboohr.com') && first === 'careers') return fetchBambooDetail(host.split('.')[0], rest[0]);
    if (host === 'ats.rippling.com') {
      const parts = [first, ...rest];
      const at = parts.indexOf('jobs');
      return at > 0 ? fetchRipplingDetail(parts[at - 1], parts[at + 1]) : null;
    }
    const html = await fetchText(job.url, { retries: 0, timeoutMs: 20000 });
    const posting = jobPostingFromHtml(html);
    return posting?.description ? posting : embeddedPosting(html);
  };
}

export const canEnrich = (job) => {
  try {
    const { protocol, hostname } = new URL(job.url);
    return protocol === 'https:' && hostname.includes('.') && !/^[\d.]+$/.test(hostname) && !CLOSED_HOSTS.test(hostname);
  } catch {
    return false;
  }
};

/** These sites tolerate few requests, so lookups wait until their boards have been scanned. */
export const isGuarded = (job) => {
  const host = new URL(job.url).hostname.toLowerCase();
  return isWorkday(host) || isEightfold(host);
};

/** Failed lookups wait 6h, 12h, 24h... (up to a week) so dead links don't use up every run. */
export const enrichDue = (attempt, now) => !attempt || now - attempt.at >= Math.min(168, 6 * 2 ** (attempt.n - 1)) * HOUR;

/** Groups lookups so each host is read one page at a time; every Workday tenant shares one queue. */
export function enrichQueues(jobs, { maxWorkday = 25 } = {}) {
  const queues = Map.groupBy(jobs, (j) => {
    const host = new URL(j.url).hostname.toLowerCase();
    return isWorkday(host) ? 'workday' : host;
  });
  if (queues.has('workday')) queues.set('workday', queues.get('workday').slice(0, maxWorkday));
  return [...queues];
}

export const enrichPause = (queue) => sleep(queue === 'workday' ? 1500 : isEightfold(queue) ? 6000 : 400);