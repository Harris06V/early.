import { fetchText, sleep } from '../lib/http.mjs';
import { htmlToText } from '../lib/text.mjs';

export async function fetchGoogle() {
  const base = 'https://www.google.com/about/careers/applications/';
  const jobs = new Map();
  for (let page = 1; page <= 10; page++) {
    if (page > 1) await sleep(700);
    const html = await fetchText(`${base}jobs/results/?location=Canada&target_level=INTERN_AND_APPRENTICE&page=${page}`);
    if (/No matching jobs found|Showing 0 to 0 of 0 rows/i.test(html)) break;
    const range = html.match(/Showing (\d+) to (\d+) of (\d+) rows/);
    const before = jobs.size;
    for (const card of html.split(/<h3\b[^>]*>/).slice(1)) {
      const link = card.match(/href="(jobs\/results\/(\d+)[^"?]*)/);
      if (!link) continue;
      const locations = [...card.matchAll(/<span class="r0wTof[^"]*">([^<]+)/g)]
        .map(([, name]) => htmlToText(name).replace(/^;\s*/, ''));
      if (!locations.length) throw new Error('Google location markup changed');
      const title = htmlToText(card.split('</h3>')[0]);
      const qualifications = htmlToText(card.match(/<h4>Minimum qualifications<\/h4>([\s\S]*?)<\/ul>/)?.[1]);
      jobs.set(link[2], {
        id: `google:${link[2]}`, url: base + link[1], title,
        hint: /student researcher/i.test(title) && /computer science/i.test(qualifications) ? 'Software' : undefined,
        description: qualifications ? `Minimum qualifications\n${qualifications}` : undefined,
        locations: [...new Set(locations)], internHint: true,
      });
    }
    if (!range || jobs.size === before) throw new Error('Incomplete Google Careers results');
    if (Number(range[2]) >= Number(range[3])) break;
  }
  return [...jobs.values()];
}

export async function fetchApple() {
  const base = 'https://jobs.apple.com/en-ca';
  const jobs = new Map();
  for (let page = 1; page <= 10; page++) {
    if (page > 1) await sleep(700);
    const html = await fetchText(`${base}/search?location=canada-CANC&team=internships-STDNT-INTRN&page=${page}`);
    // The search page embeds a JSON string literal. Never execute the page script.
    const encoded = html.match(/window\.__staticRouterHydrationData\s*=\s*JSON\.parse\((.*?)\);<\/script>/)?.[1];
    const search = encoded && JSON.parse(JSON.parse(encoded)).loaderData?.search;
    if (!Array.isArray(search?.searchResults) || !Number.isInteger(search.totalRecords)) throw new Error('Invalid Apple Jobs results');
    const before = jobs.size;
    for (const job of search.searchResults) {
      if (!job.reqId || !job.transformedPostingTitle) throw new Error('Invalid Apple job link');
      jobs.set(job.reqId, {
        id: `apple:${job.reqId}`, url: `${base}/details/${job.reqId}/${job.transformedPostingTitle}`,
        title: job.postingTitle, description: job.jobSummary, internHint: true,
        locations: job.locations.map(l => [l.city || l.name, l.stateProvince, l.countryName].filter(Boolean).join(', ')),
        postedAt: Date.parse(job.postDateInGMT) || null, postedPrecise: true,
      });
    }
    if (jobs.size >= search.totalRecords) break;
    if (jobs.size === before) throw new Error('Incomplete Apple Jobs results');
  }
  return [...jobs.values()];
}
