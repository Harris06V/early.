import { fetchJson } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';
import { normalizePay, payPeriod } from '../lib/pay.mjs';

export function leverDescription(p) {
  const lists = (p.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join('\n\n');
  return [p.descriptionPlain || htmlToText(p.description), lists, p.additionalPlain || htmlToText(p.additional), p.salaryDescriptionPlain]
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

export const leverPay = ({ salaryRange: s }) => (s ? normalizePay({ min: s.min, max: s.max, currency: s.currency, period: payPeriod(s.interval) }) : null);

export async function fetchLever(source) {
  const postings = await fetchJson(`https://api.lever.co/v0/postings/${encodeURIComponent(source.slug)}?mode=json`);
  return postings.map((p) => ({
    id: `lever:${p.id}`,
    title: p.text,
    url: p.hostedUrl,
    internHint: /intern|co-?op|student/i.test(p.categories?.commitment || ''),
    locations: [
      ...(p.categories?.allLocations?.length ? p.categories.allLocations : [p.categories?.location]),
      p.workplaceType === 'remote' ? `Remote${p.country ? ` ${p.country}` : ''}` : null,
    ].filter(Boolean),
    // Lever's createdAt is draft creation, not publication, so it isn't a trustworthy posted date.
    postedAt: null,
    pay: leverPay(p),
    description: leverDescription(p),
  }));
}
