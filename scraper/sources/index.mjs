import { fetchGreenhouse } from './greenhouse.mjs';
import { fetchLever } from './lever.mjs';
import { fetchAshby } from './ashby.mjs';
import { fetchWorkday, parseWorkdayUrl } from './workday.mjs';
import { fetchSuccessFactors } from './successfactors.mjs';
import { fetchAmazon } from './amazon.mjs';
import { fetchSimplify } from './simplify.mjs';
import { fetchLinkedIn } from './linkedin.mjs';
import { fetchEightfold } from './eightfold.mjs';
import { fetchRecruitee } from './recruitee.mjs';
import { fetchSmartRecruiters } from './smartrecruiters.mjs';
import { fetchApple, fetchGoogle } from './canada.mjs';
import { fetchOracle, parseOracleUrl } from './oracle.mjs';
import { fetchWorkable } from './workable.mjs';
import { fetchBambooHR } from './bamboohr.mjs';
import { fetchRippling } from './rippling.mjs';

/**
 * lane: sources in the same lane run sequentially, and one that answers 429 gets another turn once the lane is done.
 * lanes: split a lane into this many parallel ones. A host always stays in the same one.
 * sharedHost: every board in the lane lives on one host, so a 429 applies to all of them.
 * holdDays: the source only lists recent postings, so a job it stops listing isn't closed until it has been unseen this long.
 */
export const ADAPTERS = {
  apple: { fetch: fetchApple, everyMinutes: 15, lane: null, label: 'Apple Jobs Canada' },
  google: { fetch: fetchGoogle, everyMinutes: 15, lane: null, label: 'Google Careers Canada' },
  smartrecruiters: { fetch: fetchSmartRecruiters, everyMinutes: 15, lane: 'smartrecruiters', sharedHost: true, label: 'SmartRecruiters' },
  eightfold: { fetch: fetchEightfold, everyMinutes: 15, lane: 'eightfold', label: 'Eightfold' },
  recruitee: { fetch: fetchRecruitee, everyMinutes: 15, lane: null, label: 'Recruitee' },
  greenhouse: { fetch: fetchGreenhouse, everyMinutes: 0, lane: null, label: 'Greenhouse' },
  lever: { fetch: fetchLever, everyMinutes: 0, lane: null, label: 'Lever' },
  ashby: { fetch: fetchAshby, everyMinutes: 0, lane: null, label: 'Ashby' },
  workday: { fetch: fetchWorkday, everyMinutes: 15, lane: 'workday', lanes: 3, label: 'Workday' },
  oracle: { fetch: fetchOracle, everyMinutes: 15, lane: null, label: 'Oracle Recruiting' },
  workable: { fetch: fetchWorkable, everyMinutes: 60, lane: 'workable', sharedHost: true, label: 'Workable' },
  bamboohr: { fetch: fetchBambooHR, everyMinutes: 15, lane: null, label: 'BambooHR' },
  rippling: { fetch: fetchRippling, everyMinutes: 15, lane: null, label: 'Rippling' },
  successfactors: { fetch: fetchSuccessFactors, everyMinutes: 10, lane: null, label: 'SuccessFactors' },
  amazon: { fetch: fetchAmazon, everyMinutes: 10, lane: null, label: 'Amazon Jobs' },
  simplify: { fetch: fetchSimplify, everyMinutes: 0, lane: null, label: 'Simplify (community)' },
  linkedin: { fetch: fetchLinkedIn, everyMinutes: 20, lane: null, label: 'LinkedIn', holdDays: 21 },
};

export const GLOBAL_SOURCES = ['simplify', 'linkedin'];

export function sourceId(source) {
  switch (source.ats) {
    case 'workday': {
      const { tenant, site } = parseWorkdayUrl(source.url);
      return `workday:${tenant}/${site}`;
    }
    case 'oracle': {
      const { host, site } = parseOracleUrl(source.url);
      return `oracle:${host}/${site}`;
    }
    case 'successfactors':
      return `successfactors:${new URL(source.url).hostname}`;
    case 'apple':
    case 'google':
    case 'amazon':
    case 'simplify':
    case 'linkedin':
      return source.ats;
    default:
      return `${source.ats}:${source.slug}`;
  }
}

export function buildSourceList(companySources, { global = true } = {}) {
  const list = [...(global ? GLOBAL_SOURCES.map((ats) => ({ ats, company: null })) : []), ...companySources];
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
