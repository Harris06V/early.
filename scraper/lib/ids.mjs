import { companyKey } from './companies.mjs';

const TRACKING_PARAMS = /^(utm_[a-z]+|ref|source|src|gh_src|lever-source|lever-origin|trk|refid|ccuid|iis|iisn)$/i;
const PRIVATE_PARAMS = /^(?:.*[_-])?(?:token|accessToken|auth|authorization|password|passcode|secret|apiKey|api_key|session|sessionid|email|signature|sig|credential|jwt)$/i;

export function cleanUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.username || url.password || !/^https?:$/.test(url.protocol)) return '';
    url.protocol = 'https:';
    for (const key of [...url.searchParams.keys()]) {
      // Greenhouse uses a numeric "token" as a public posting ID.
      if (key === 'token' && url.hostname.endsWith('.greenhouse.io') && url.searchParams.getAll(key).every(v => /^\d+$/.test(v))) continue;
      if (TRACKING_PARAMS.test(key) || PRIVATE_PARAMS.test(key)) url.searchParams.delete(key);
    }
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

/**
 * Derives a stable, source-independent id from a posting URL so the same job
 * found via an aggregator and via the company's ATS collapses into one record.
 */
export function canonicalIdFromUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  let m;
  if ((host.endsWith('.eightfold.ai') || host === 'apply.careers.microsoft.com') && (m = path.match(/\/careers\/job\/(\d+)/))) return `ef:${host}:${m[1]}`;
  if (host.endsWith('.recruitee.com') && (m = path.match(/^\/o\/([^/]+)/))) return `recruitee:${host}:${m[1]}`;
  if (path.includes('/job/') && (m = path.match(/\/(\d+)\/?$/)) &&
      (url.searchParams.get('ats') === 'successfactors' || host === 'careers.deloitte.ca')) return `sf:${host}:${m[1]}`;

  const ghJid = url.searchParams.get('gh_jid');
  if (ghJid && /^\d+$/.test(ghJid)) return `gh:${ghJid}`;
  if (host.endsWith('greenhouse.io') && (m = path.match(/\/jobs\/(\d+)/))) return `gh:${m[1]}`;
  if (host === 'jobs.lever.co' && (m = path.match(/^\/[^/]+\/([0-9a-f-]{36})/i))) return `lever:${m[1].toLowerCase()}`;
  if (host === 'jobs.ashbyhq.com' && (m = path.match(/^\/[^/]+\/([0-9a-f-]{36})/i))) return `ashby:${m[1].toLowerCase()}`;
  if (host.endsWith('myworkdayjobs.com') && (m = path.match(/\/job\/(?:.*\/)?([^/]+)$/))) {
    return `wd:${host.split('.')[0]}:${m[1].toLowerCase()}`;
  }
  if (host.endsWith('amazon.jobs') && (m = path.match(/\/jobs\/(\d+)/))) return `amazon:${m[1]}`;
  if (host.endsWith('.oraclecloud.com') && (m = path.match(/\/sites\/[^/]+\/(?:job|requisitions\/preview)\/(\d+)/))) return `oracle:${host}:${m[1]}`;
  if (host === 'apply.workable.com' && (m = path.match(/\/j\/([0-9A-F]{8,})/i))) return `workable:${m[1].toUpperCase()}`;
  if (host.endsWith('.bamboohr.com') && (m = path.match(/^\/careers\/(\d+)/))) return `bamboohr:${host.split('.')[0]}:${m[1]}`;
  if (host === 'ats.rippling.com' && (m = path.match(/\/jobs\/([0-9a-f-]{36})/i))) return `rippling:${m[1].toLowerCase()}`;
  if (host.includes('smartrecruiters.com') && (m = path.match(/\/(\d{6,})/))) return `sr:${m[1]}`;
  return null;
}

const TITLE_NOISE = /\b(summer|fall|autumn|winter|spring)\s*(term\s*)?['’]?\d{2,4}\b|\b20\d{2}\b|\((.*?)\)|\b(remote|hybrid|onsite|on-site)\b/gi;

export function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(TITLE_NOISE, ' ')
    .replace(/\binternship\b|\binterns\b/g, 'intern')
    .replace(/\bco-?op\b/g, 'coop')
    .replace(/[^a-z0-9+#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cityOf(location) {
  return String(location || '')
    .toLowerCase()
    .split(/[,|/-]/)[0]
    .replace(/\b(remote|hybrid|in)\b/g, '')
    .trim();
}

export function fingerprint(company, title) {
  return `${companyKey(company)}|${normalizeTitle(title)}`;
}

export function safeFileId(id) {
  return id.replace(/[^a-z0-9_-]+/gi, '_');
}
