import { fetchJson } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';
import { parsePostedDate } from '../lib/jsonld.mjs';

export async function fetchWorkableDetail(slug, code) {
  const d = await fetchJson(`https://apply.workable.com/api/v2/accounts/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(code)}`, { retries: 1 });
  return { description: [d.description, d.requirements, d.benefits].map(htmlToText).filter(Boolean).join('\n\n'), ...parsePostedDate(d.published) };
}

/** Workable's public widget feed lists a whole board in one request; only new internships need a second call. */
export async function fetchWorkable({ slug }, ctx) {
  const { jobs } = await fetchJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`, { retries: 1 });
  if (!Array.isArray(jobs)) throw new Error('Invalid Workable board');
  const out = [];
  for (const j of jobs) {
    if (!j.shortcode || !isInternship(j.title) || !isSoftwareRole(j.title)) continue;
    const id = `workable:${j.shortcode}`;
    const places = j.locations?.length ? j.locations : [j];
    const posting = {
      id,
      title: j.title,
      url: `https://apply.workable.com/${slug}/j/${j.shortcode}/`,
      locations: [...places.map((l) => [l.city, l.region || l.state, l.country].filter(Boolean).join(', ')), j.telecommuting ? `Remote ${j.country || ''}`.trim() : null].filter(Boolean),
      ...parsePostedDate(j.published_on),
    };
    if (!ctx.hasDescription(id)) {
      try {
        posting.description = (await fetchWorkableDetail(slug, j.shortcode)).description;
      } catch (error) {
        ctx.log(`  detail failed for ${id}: ${error.message}`);
      }
        }
    out.push(posting);
  }
  return out;
}
