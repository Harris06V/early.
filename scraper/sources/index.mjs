import { fetchGreenhouse } from './greenhouse.mjs';
import { fetchLever } from './lever.mjs';
import { fetchAshby } from './ashby.mjs';
import { fetchWorkday, parseWorkdayUrl } from './workday.mjs';
import { fetchSuccessFactors } from './successfactors.mjs';
import { fetchAmazon } from './amazon.mjs';
import { fetchSimplify } from './simplify.mjs';

/** lane: sources in the same lane run sequentially (Workday shares one per-IP rate limit). */
export const ADAPTERS = {
  greenhouse: { fetch: fetchGreenhouse, everyMinutes: 0, lane: null, label: 'Greenhouse' },
  lever: { fetch: fetchLever, everyMinutes: 0, lane: null, label: 'Lever' },
  ashby: { fetch: fetchAshby, everyMinutes: 0, lane: null, label: 'Ashby' },
  workday: { fetch: fetchWorkday, everyMinutes: 15, lane: 'workday', label: 'Workday' },
  successfactors: { fetch: fetchSuccessFactors, everyMinutes: 10, lane: null, label: 'SuccessFactors' },
  amazon: { fetch: fetchAmazon, everyMinutes: 10, lane: null, label: 'Amazon Jobs' },
  simplify: { fetch: fetchSimplify, everyMinutes: 0, lane: null, label: 'Simplify (community)' },
};

export function sourceId(source) {
  switch (source.ats) {
    case 'workday': {
      const { tenant, site } = parseWorkdayUrl(source.url);
      return `workday:${tenant}/${site}`;
    }
    case 'successfactors':
      return `successfactors:${new URL(source.url).hostname}`;
    case 'amazon':
    case 'simplify':
      return source.ats;
    default:
      return `${source.ats}:${source.slug}`;
  }
}

export function buildSourceList(companySources) {
  const list = [{ ats: 'simplify', company: null }, ...companySources];
  const seen = new Set();
  return list
    .filter((s) => {
      if (!ADAPTERS[s.ats]) throw new Error(`Unknown ats "${s.ats}" for ${s.company}`);
      const id = sourceId(s);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((s) => ({ ...s, id: sourceId(s), adapter: ADAPTERS[s.ats] }));
}
