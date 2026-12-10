import { fetchJson } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';

function addressString(address, fallback) {
  const a = address?.postalAddress;
  const parts = [a?.addressLocality, a?.addressRegion, a?.addressCountry].filter(Boolean);
  return parts.length ? parts.join(', ') : fallback;
}

export async function fetchAshbyBoard(slug) {
  const { jobs = [] } = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`, { timeoutMs: 40000 });
  return jobs.filter((j) => j.isListed !== false);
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
    description: j.descriptionPlain || htmlToText(j.descriptionHtml),
  };
}

export async function fetchAshby(source) {
  return (await fetchAshbyBoard(source.slug)).map(ashbyPosting);
}
