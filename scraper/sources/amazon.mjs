import { fetchJson } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';

const CATEGORIES = ['software-development', 'machine-learning-science', 'data-science'];

export async function fetchAmazon() {
  const params = new URLSearchParams({ base_query: 'intern', result_limit: '100', offset: '0', sort: 'recent' });
  for (const c of CATEGORIES) params.append('category[]', c);
  for (const c of ['USA', 'CAN']) params.append('normalized_country_code[]', c);

  const data = await fetchJson(`https://www.amazon.jobs/en/search.json?${params}`);
  return (data.jobs || []).map((j) => ({
    id: `amazon:${j.id_icims}`,
    company: /amazon|aws/i.test(j.company_name || 'Amazon') ? 'Amazon' : j.company_name,
    title: j.title,
    url: `https://www.amazon.jobs${j.job_path}`,
    locations: [j.normalized_location || j.location].filter(Boolean),
    postedAt: Date.parse(j.posted_date) || null,
    description: [
      htmlToText(j.description),
      j.basic_qualifications && `Basic qualifications\n${htmlToText(j.basic_qualifications)}`,
      j.preferred_qualifications && `Preferred qualifications\n${htmlToText(j.preferred_qualifications)}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  }));
}
