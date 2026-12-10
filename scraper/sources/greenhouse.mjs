import { fetchJson, mapPool } from '../lib/http.mjs';
import { isInternship, isSoftwareRole } from '../lib/classify.mjs';
import { htmlToText } from '../lib/text.mjs';

const splitLocations = (name) => String(name || '').split(/\s*;\s*|\s+\|\s+|\s+or\s+/i).filter(Boolean);

export async function fetchGreenhouse(source, ctx) {
  const base = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(source.slug)}`;
  const { jobs = [] } = await fetchJson(`${base}/jobs`);
  const candidates = jobs.filter((j) => isInternship(j.title) && isSoftwareRole(j.title));

  return mapPool(candidates, 4, async (j) => {
    const id = `gh:${j.id}`;
    let description;
    let locations = splitLocations(j.location?.name);
    // The list endpoint is cheap; the detail call (full description) runs once per new posting.
    if (!ctx.hasDescription(id)) {
      try {
        const detail = await fetchJson(`${base}/jobs/${j.id}`, { retries: 1 });
        description = htmlToText(detail.content);
        const offices = (detail.offices || []).map((o) => o.location || o.name).filter(Boolean);
        if (!locations.length && offices.length) locations = offices;
      } catch (error) {
        ctx.log(`  detail failed for ${id}: ${error.message}`);
      }
    }
    return {
      id,
      title: j.title,
      url: j.absolute_url,
      locations,
      postedAt: Date.parse(j.first_published || j.updated_at) || null,
      postedPrecise: Boolean(j.first_published),
      description,
    };
  });
}
