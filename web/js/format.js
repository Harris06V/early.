const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function publicLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function timeAgo(ts, now = Date.now()) {
  if (!ts) return '—';
  const diff = Math.max(0, now - ts);
  if (diff < MIN) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MIN)} min ago`;
  if (diff < DAY) {
    const h = Math.floor(diff / HOUR);
    return `${h} hour${h > 1 ? 's' : ''} ago`;
  }
  const d = Math.floor(diff / DAY);
  if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return formatDate(ts);
}

export function freshness(ts, now = Date.now()) {
  const diff = now - ts;
  if (diff < HOUR) return 'fresh';
  if (diff < 6 * HOUR) return 'recent';
  if (diff < DAY) return 'today';
  if (diff < 7 * DAY) return 'week';
  return 'old';
}

export function formatDate(ts, withYear = false) {
  if (!ts) return '—';
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear || !sameYear ? { year: 'numeric' } : {}) });
}

/** Employers often publish only a calendar day, stored as midnight UTC. Read it in UTC so it doesn't slip to the day before. */
export function postedDay(job, withYear = false) {
  const d = new Date(job.postedAt);
  const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear || !sameYear ? { year: 'numeric' } : {}), ...(job.postedPrecise ? {} : { timeZone: 'UTC' }) });
}

/** When the job went up, saying so when the date is a feed's or only our own first sighting. */
export function postedLabel(job) {
  if (job.postedAt) {
    return job.postedFrom === 'feed'
      ? { text: `Listed ${postedDay(job)}`, title: 'Date a job feed listed this role. The employer may have posted it earlier.' }
      : { text: `Posted ${postedDay(job)}`, title: 'Posting date' };
  }
  if (job.discoveredAt && !job.baseline) return { text: `First seen ${formatDate(job.discoveredAt)}`, title: 'The employer does not publish a posting date' };
  return { text: 'Posting date not given', title: 'The employer does not publish a posting date' };
}

const CANADIAN = ['gta', 'ontario', 'canada', 'remote_ca'];
const AMERICAN = ['us', 'remote_us'];

function payCurrency(job) {
  if (job.pay.currency) return job.pay.currency;
  const regions = job.regions || [];
  if (regions.length && regions.every((r) => CANADIAN.includes(r))) return 'CAD';
  return regions.length && regions.every((r) => AMERICAN.includes(r)) ? 'USD' : '';
}

/** Pay as an hourly rate, with the employer's own figure alongside when it was converted. */
export function payLabel(job) {
  const p = job.pay;
  if (!p) return null;
  const range = (min, max, digits) => {
    const f = (n) => n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? digits : 0, maximumFractionDigits: digits });
    return f(min) === f(max) ? `$${f(min)}` : `$${f(min)}–$${f(max)}`;
  };
  const currency = payCurrency(job);
  const unit = currency ? ` ${currency}` : '';
  const original = `Listed as ${range(p.min, p.max, 2)}${unit} per ${p.period}`;
  if (p.period === 'hour') return { value: range(p.min, p.max, 2), currency, title: original, original: null };
  return {
    value: `≈ ${range(p.hourlyMin, p.hourlyMax, 0)}`,
    currency,
    title: `${original}. Converted using 40 hours a week.`,
    original: `${range(p.min, p.max, 2)}/${p.period}`,
  };
}

/** Discovery label: honest about postings that predate tracking (baseline). */
export function ageLabel(job, now = Date.now()) {
  if (job.baseline) {
    if (!job.postedAt) return { text: 'Earlier', cls: 'baseline' };
    return { text: now - job.postedAt < DAY ? timeAgo(job.postedAt, now) : postedDay(job), cls: 'baseline' };
  }
  return { text: timeAgo(job.firstSeenAt, now), cls: freshness(job.firstSeenAt, now) };
}

function hash(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export function logo(company, domain, size = '') {
  const hue = hash(company) % 360;
  const letter = esc((company || '?').replace(/^[^a-z0-9]+/i, '')[0]?.toUpperCase() || '?');
  const style = `background:hsl(${hue} 22% 17%);color:hsl(${hue} 55% 78%)`;
  // Initials stay underneath the local logo if the image is unavailable.
  return `<div class="logo ${size}" data-domain="${esc(domain)}" data-company="${esc(company)}" style="${style}" aria-hidden="true">${letter}</div>`;
}

export const REGION_LABELS = {
  gta: 'GTA',
  ontario: 'Ontario',
  remote_ca: 'Remote · Canada',
  canada: 'Canada',
  us: 'United States',
  remote_us: 'Remote · US',
  remote: 'Remote',
  intl: 'International',
  unknown: 'Unspecified',
};

export const SOURCE_LABELS = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  workday: 'Workday',
  successfactors: 'SuccessFactors',
  eightfold: 'Eightfold',
  recruitee: 'Recruitee',
  smartrecruiters: 'SmartRecruiters',
  oracle: 'Oracle Recruiting',
  workable: 'Workable',
  bamboohr: 'BambooHR',
  rippling: 'Rippling',
  amazon: 'Amazon Jobs',
  google: 'Google Careers Canada',
  apple: 'Apple Jobs Canada',
  simplify: 'Simplify',
  linkedin: 'LinkedIn',
};

export function locationSummary(job, max = 2) {
  const locs = job.locations || [];
  if (!locs.length) return REGION_LABELS[job.regions?.[0]] || 'Location n/a';
  const short = locs.map((l) => l.replace(/,\s*(Canada|CAN|USA|United States)$/i, ''));
  return short.length > max ? `${short.slice(0, max).join(' / ')} +${short.length - max}` : short.join(' / ');
}

export const icons = {
  bookmark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M6 3.5h12v17l-6-4-6 4z"/></svg>',
  external: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  star: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z"/></svg>',
};
