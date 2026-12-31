import { isInternship, isSeniorTitle, isSoftwareRole } from '../lib/classify.mjs';
import { fetchJson } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';

function listing(p, slug) {
  const loc = p.location || {};
  const location = loc.fullLocation || [loc.city, loc.region, 'Canada'].filter(Boolean).join(', ');
  const internHint = [p.typeOfEmployment, p.experienceLevel].some(
    (field) => /^(intern|internship)$/i.test(field?.id) || isInternship(field?.label || ''),
  );
  return {
    id: `sr:${p.id}`,
    title: p.name,
    url: `https://jobs.smartrecruiters.com/${slug}/${p.id}`,
    internHint,
    locations: loc.remote && !loc.hybrid ? [location, 'Remote Canada'] : [location],
    postedAt: Date.parse(p.releasedDate) || null,
    postedPrecise: true,
  };
}

export async function fetchSmartRecruitersDetail(slug, id) {
  const detail = await fetchJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings/${encodeURIComponent(id)}`);
  const sections = detail.jobAd?.sections;
  return {
    description: ['jobDescription', 'qualifications', 'additionalInformation'].map((key) => htmlToText(sections?.[key]?.text)).filter(Boolean).join('\n\n'),
    postedAt: Date.parse(detail.releasedDate) || null,
    postedPrecise: true,
  };
}

export async function fetchSmartRecruiters(source, ctx = {}) {
  const slug = encodeURIComponent(source.slug);
  const base = `https://api.smartrecruiters.com/v1/companies/${slug}/postings`;
  const postings = new Map();
  let offset = 0;
  while (true) {
    // Country codes are case-sensitive: uppercase CA returns an empty feed.
    const page = await fetchJson(`${base}?country=ca&limit=100&offset=${offset}`);
    if (page.offset !== offset || !Number.isInteger(page.totalFound) || page.totalFound < 0 || !Array.isArray(page.content)) {
      throw new Error(`Invalid SmartRecruiters page for ${slug} at offset ${offset}`);
    }
    const before = postings.size;
    for (const p of page.content) {
      if (!p.id || !p.name) throw new Error(`Invalid SmartRecruiters posting for ${slug}`);
      postings.set(p.id, listing(p, slug));
    }
    offset += page.content.length;
    if (offset >= page.totalFound) break;
    if (postings.size === before) throw new Error(`Incomplete SmartRecruiters feed for ${slug} at offset ${offset}`);
  }

  // Only fetch detail pages for potential matches. The numeric public URL works without a title suffix.
  for (const [id, job] of postings) {
    if (!isSoftwareRole(job.title) || isSeniorTitle(job.title)) continue;
    if (!(job.internHint || isInternship(job.title)) || ctx.hasDescription?.(job.id)) continue;
    try {
      job.description = (await fetchSmartRecruitersDetail(source.slug, id)).description;
    } catch (error) {
      ctx.log?.(`  detail failed for ${job.id}: ${error.message}`);
      if (error.status === 429) break;
    }
  }
  return [...postings.values()];
}
