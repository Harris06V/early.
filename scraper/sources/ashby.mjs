import { fetchJson } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';
import { combinePay, payPeriod } from '../lib/pay.mjs';

function addressString(address, fallback) {
  const a = address?.postalAddress;
  const parts = [a?.addressLocality, a?.addressRegion, a?.addressCountry].filter(Boolean);
  return parts.length ? parts.join(', ') : fallback;
}

export async function fetchAshbyBoard(slug) {
  const { jobs = [] } = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`, { timeoutMs: 40000 });
  return jobs.filter((j) => j.isListed !== false);
}

export function ashbyPay(compensation) {
  const parts = (compensation?.compensationTiers || []).flatMap((t) => t.components || []).filter((c) => c.compensationType === 'Salary');
  return combinePay(parts.map((c) => ({ min: c.minValue, max: c.maxValue, currency: c.currencyCode, period: payPeriod(c.interval) })));
}

export function ashbyPosting(j) {
  return {
    id: `ashby:${j.id}`,
    title: j.title,
    url: j.jobUrl,
    internHint: /intern/i.test(j.employmentType || ''),
    locations: [
      addressString(j.address, j.location),
      ...(j.secondaryLocations || []).map((s) => addressString(s.address, s.location)),
      j.isRemote ? 'Remote' : null,
    ].filter(Boolean),
    postedAt: Date.parse(j.publishedAt) || null,
    postedPrecise: true,
    pay: ashbyPay(j.compensation),
    description: j.descriptionPlain || htmlToText(j.descriptionHtml),
  };
}

export async function fetchAshby(source) {
  return (await fetchAshbyBoard(source.slug)).map(ashbyPosting);
}
