import { fetchJson, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { parsePostedDate } from '../lib/jsonld.mjs';

// Oracle Recruiting Cloud career sites. Keyword search is fuzzy, so pages are few and titles are checked here.
const PACE_MS = 500;
const PAGE_SIZE = 50;
const MAX_PAGES = 2;
const QUERIES = ['intern', 'co-op', 'student'];

export function parseOracleUrl(raw) {
  const url = new URL(raw);
  const [, site, jobId] = url.pathname.match(/\/sites\/([^/]+)(?:\/(?:job|requisitions\/preview)\/(\d+))?/) || [];
  return { host: url.hostname, site, jobId: jobId || null };
}

const api = (host, resource, finder, expand) =>
  fetchJson(`https://${host}/hcmRestApi/resources/latest/${resource}?onlyData=true&expand=${expand}&finder=${finder}`);

function locationsOf(r) {
  // Some employers publish only a country; the work location then names the city.
  const work = (r.workLocation || []).filter((w) => w.TownOrCity).map((w) => [w.TownOrCity, w.Region2, w.Country].filter(Boolean).join(', '));
  const primary = r.PrimaryLocation?.includes(',') || !work.length ? [r.PrimaryLocation] : work;
  return [...primary, ...(r.secondaryLocations || []).map((l) => l.Name)].filter(Boolean);
}

export async function fetchOracleDetail({ host, site, jobId }) {
  const { items } = await api(host, 'recruitingCEJobRequisitionDetails', `ById;Id=%22${jobId}%22,siteNumber=${site}`, 'all');
  const d = items?.[0];
  if (!d) return null;
  const flex = (d.requisitionFlexFields || []).filter((f) => f.Value).map((f) => `${f.Prompt}: ${f.Value}`).join('\n');
  return {
    description: [d.ExternalDescriptionStr, d.ExternalResponsibilitiesStr, d.ExternalQualificationsStr, flex, d.CorporateDescriptionStr]
      .map(htmlToText).filter(Boolean).join('\n\n'),
    ...parsePostedDate(d.ExternalPostedStartDate),
  };
}

export async function fetchOracle(source, ctx) {
  const { host, site } = parseOracleUrl(source.url);
  const found = new Map();
  let requests = 0;
  for (const keyword of source.queries || QUERIES) {
    for (let page = 0; page < MAX_PAGES; page++) {
      if (requests++) await sleep(PACE_MS);
      const finder = `findReqs;siteNumber=${site},limit=${PAGE_SIZE},offset=${page * PAGE_SIZE},keyword=${encodeURIComponent(keyword)},sortBy=RELEVANCY`;
      const { items } = await api(host, 'recruitingCEJobRequisitions', finder, 'requisitionList.secondaryLocations,requisitionList.workLocation');
      const result = items?.[0];
      if (!Array.isArray(result?.requisitionList)) throw new Error('Invalid Oracle results');
      for (const r of result.requisitionList) if (isInternship(r.Title) && isSoftwareRole(r.Title)) found.set(r.Id, r);
      if ((page + 1) * PAGE_SIZE >= result.TotalJobsCount) break;
    }
  }

  const out = [];
  for (const [jobId, r] of found) {
    const id = `oracle:${host}:${jobId}`;
    const posting = {
      id,
      title: r.Title,
      url: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/${jobId}`,
      locations: locationsOf(r),
      ...parsePostedDate(r.PostedDate),
    };
    if (!ctx.hasDescription(id)) {
      await sleep(PACE_MS);
      try {
        posting.description = (await fetchOracleDetail({ host, site, jobId }))?.description;
      } catch (error) {
        ctx.log(`  detail failed for ${id}: ${error.message}`);
        if (error.status === 429) throw error;
      }
    }
    out.push(posting);
  }
  return out;
}
