import { fetchJson, sleep } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { combinePay, payPeriod } from '../lib/pay.mjs';

const PACE_MS = 400;
const board = (slug) => `https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(slug)}/jobs`;

export async function fetchRipplingDetail(slug, uuid) {
  const d = await fetchJson(`${board(slug)}/${uuid}`, { retries: 1 });
  return {
    description: [d.description?.role, d.description?.company].map(htmlToText).filter(Boolean).join('\n\n'),
    // createdOn is when the requisition was drafted, not when it was posted, so no date is reported.
    pay: combinePay((d.payRangeDetails || []).map((p) => ({ min: p.rangeStart, max: p.rangeEnd, currency: p.currency, period: payPeriod(p.frequency) }))),
    locations: d.workLocations || [],
  };
}

export async function fetchRippling({ slug }, ctx) {
  const jobs = await fetchJson(board(slug));
  if (!Array.isArray(jobs)) throw new Error('Invalid Rippling board');
  const byId = new Map();
  for (const j of jobs) {
    if (!j.uuid || !isInternship(j.name) || !isSoftwareRole(j.name)) continue;
    const seen = byId.get(j.uuid);
    // A role with several offices is listed once per office.
    if (seen) seen.locations.push(j.workLocation?.label);
    else byId.set(j.uuid, { id: `rippling:${j.uuid}`, title: j.name, url: j.url, locations: [j.workLocation?.label], postedAt: null });
  }
  const out = [];
  for (const [uuid, posting] of byId) {
    posting.locations = posting.locations.filter(Boolean);
    if (!ctx.hasDescription(posting.id)) {
      await sleep(PACE_MS);
      try {
        const detail = await fetchRipplingDetail(slug, uuid);
        Object.assign(posting, detail, { locations: detail.locations.length ? detail.locations : posting.locations });
      } catch (error) {
        ctx.log(`  detail failed for ${posting.id}: ${error.message}`);
      }
    }
    out.push(posting);
  }
  return out;
}
