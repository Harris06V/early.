import { fetchJson, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { extractPay } from '../lib/pay.mjs';
import { parsePostedDate } from '../lib/jsonld.mjs';

const PACE_MS = 400;

export async function fetchBambooDetail(slug, jobId) {
  const { result } = await fetchJson(`https://${slug}.bamboohr.com/careers/${jobId}/detail`, { retries: 1 });
  const j = result?.jobOpening;
  if (!j) return null;
  const place = [j.location?.city, j.location?.state, j.location?.addressCountry].filter(Boolean).join(', ');
  return {
    description: htmlToText(j.description),
    ...parsePostedDate(j.datePosted),
    pay: extractPay(`Compensation: ${j.compensation || ''}`),
    locations: [place, String(j.locationType) === '1' ? `Remote ${j.location?.addressCountry || ''}`.trim() : null].filter(Boolean),
  };
}

export async function fetchBambooHR({ slug }, ctx) {
  const { result } = await fetchJson(`https://${slug}.bamboohr.com/careers/list`);
  if (!Array.isArray(result)) throw new Error('Invalid BambooHR board');
  const out = [];
  for (const j of result) {
    const internHint = /intern|co-?op|student/i.test(j.employmentStatusLabel || '');
    if (!(internHint || isInternship(j.jobOpeningName)) || !isSoftwareRole(j.jobOpeningName)) continue;
    const id = `bamboohr:${slug}:${j.id}`;
    const known = ctx.known(id);
    const posting = {
      id,
      title: j.jobOpeningName,
      url: `https://${slug}.bamboohr.com/careers/${j.id}`,
      internHint,
      locations: known?.locations?.length ? known.locations : [[j.location?.city, j.location?.state].filter(Boolean).join(', ')].filter(Boolean),
      postedAt: known?.postedFrom === 'employer' ? known.postedAt : null,
    };
    if (!ctx.hasDescription(id) || !posting.postedAt) {
      await sleep(PACE_MS);
      try {
        const detail = await fetchBambooDetail(slug, j.id);
        if (detail) Object.assign(posting, detail, { locations: detail.locations.length ? detail.locations : posting.locations });
      } catch (error) {
        ctx.log(`  detail failed for ${id}: ${error.message}`);
      }
    }
    out.push(posting);
  }
  return out;
}
