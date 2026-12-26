import { fetchJson } from '../lib/http.mjs';
import { canonicalIdFromUrl } from '../lib/ids.mjs';
import { htmlToText } from '../lib/text.mjs';

export async function fetchRecruitee({ slug }) {
  const { offers } = await fetchJson(`https://${slug}.recruitee.com/api/offers/`);
  if (!Array.isArray(offers)) throw new Error('Invalid Recruitee offers');
  return offers.filter((o) => o.careers_url && o.id).map((o) => ({
    id: canonicalIdFromUrl(o.careers_url) || `recruitee:${slug}:${o.id}`,
    title: o.title,
    url: o.careers_url,
    locations: o.locations?.length
      ? o.locations.map((l) => [l.city, l.state, l.country].filter(Boolean).join(', '))
      : [o.location || o.city].filter(Boolean),
    description: htmlToText([o.description, o.requirements].filter(Boolean).join('\n')),
    postedAt: Date.parse(o.published_at) || null,
    postedPrecise: true,
  }));
}
