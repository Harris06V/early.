import { classifyLocations, inCanada, inScope } from './location.mjs';
import { detectDuration, detectTerms, isClearlySoftware, isInternship, isPhD, isSoftwareRole, sortTerms, specialization } from './classify.mjs';
import { canonicalIdFromUrl, cityOf, cleanUrl, fingerprint } from './ids.mjs';
import { truncate } from './text.mjs';
import { extractPay, normalizePay } from './pay.mjs';

const HOUR = 3600000;
const DAY = 24 * HOUR;
/** A posting first seen now but published more than this long ago is a re-list, not news. */
const STALE_MS = 72 * HOUR;
const SENIOR = /\b(senior|sr\.?|staff|principal|manager|director|head of|new grad(uate)?)\b/i;

const AGGREGATORS = new Set(['simplify', 'linkedin']);
export const sourceRank = (ats) => (AGGREGATORS.has(ats) ? 1 : 3);

/** Employer systems that publish no posting date, so any date on their jobs came from a feed. */
const UNDATED = new Set(['lever', 'google', 'rippling']);
const isEmployer = (ats) => sourceRank(ats) > 1;
const postedFrom = (job) => job.postedFrom ?? (isEmployer(job.primary) && !UNDATED.has(job.primary) ? 'employer' : 'feed');

export function isRelevant(job, prefs) {
  if (job.regions.some((r) => prefs.homeRegions.includes(r))) return true;
  return Boolean(job.tier && prefs.relocateTiers.includes(job.tier) && job.regions.some((r) => prefs.relocateRegions.includes(r)));
}

/** Validates and classifies a raw adapter posting. Returns null for anything out of scope. */
export function normalizePosting(posting, source, companies, prefs) {
  const title = String(posting.title || '').replace(/\s+/g, ' ').trim();
  const url = cleanUrl(posting.url);
  if (!title || !url || !posting.id) return null;
  const intern = isInternship(title) || (posting.internHint && !SENIOR.test(title));
  if (!intern || !isSoftwareRole(title, posting.hint)) return null;
  if (!prefs.includePhD && isPhD(title, posting.degrees)) return null;

  const locations = [...new Set((posting.locations || []).map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 12);
  const regions = classifyLocations(locations);
  if (!inScope(regions)) return null;
  // Boards added for their Canadian roles span every industry and should not bring in their US ones.
  if (source.canadaOnly && !(inCanada(regions) && (posting.hint || isClearlySoftware(title)))) return null;

  const company = companies.resolve(posting.company || source.company);
  const description = posting.description ? truncate(posting.description, prefs.maxDescriptionChars) : null;
  return {
    id: posting.id,
    company: company.name,
    tier: company.tier,
    domain: company.domain,
    title,
    url,
    locations,
    regions,
    terms: sortTerms(posting.terms?.length ? posting.terms : detectTerms(title, description || '')),
    duration: detectDuration(`${title}\n${(description || '').slice(0, 3000)}`),
    spec: specialization(title),
    coop: /\bco-?op\b|work term/i.test(title),
    postedAt: posting.postedAt || null,
    postedPrecise: Boolean(posting.postedPrecise && posting.postedAt),
    // Pay is often the last line of a description, so read it before truncating.
    pay: normalizePay(posting.pay || {}) || extractPay(posting.description),
    description,
  };
}

function citiesOverlap(a, b) {
  const ca = new Set(a.map(cityOf).filter(Boolean));
  const cb = b.map(cityOf).filter(Boolean);
  if (!ca.size || !cb.length) return true;
  return cb.some((c) => ca.has(c));
}

export function createStore({ jobs = [], state = {}, prefs, companies, now = Date.now() }) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const alias = new Map();
  const byFp = new Map();
  const descriptions = new Map();
  const created = [];
  const quiet = new Set();
  state.sources ??= {};
  state.seen ??= {};
  // sourceId -> jobId -> last time that source listed the job (only for sources with holdDays).
  state.sightings ??= {};

  const index = (job) => {
    // Existing aggregator entries may predate direct support for this board.
    const canonical = canonicalIdFromUrl(job.url);
    if (canonical && canonical !== job.id) alias.set(canonical, job.id);
    for (const a of job.altIds || []) alias.set(a, job.id);
    const fp = fingerprint(job.company, job.title);
    if (!byFp.has(fp)) byFp.set(fp, []);
    byFp.get(fp).push(job);
  };
  jobs.forEach(index);

  const get = (id) => byId.get(id) || byId.get(alias.get(id));

  function find(c, sourceId) {
    const direct = get(c.id);
    if (direct) return direct;
    const candidates = byFp.get(fingerprint(c.company, c.title)) || [];
    // Never merge two distinct postings from the same source.
    return candidates.find((j) => state.seen[j.id]?.[sourceId] === undefined && citiesOverlap(j.locations, c.locations));
  }

  function create(c, source, baseline) {
    const stale = c.postedAt && now - c.postedAt > STALE_MS;
    const job = {
      id: c.id,
      company: c.company,
      tier: c.tier,
      domain: c.domain,
      title: c.title,
      url: c.url,
      locations: c.locations,
      regions: c.regions,
      terms: c.terms,
      duration: c.duration,
      spec: c.spec,
      coop: c.coop,
      postedAt: c.postedAt,
      postedPrecise: c.postedPrecise,
      ...(c.postedAt ? { postedFrom: isEmployer(source.ats) ? 'employer' : 'feed' } : {}),
      ...(c.pay ? { pay: c.pay } : {}),
      discoveredAt: now,
      // Discovery time is when we first saw it, backdated to the publish time when the source reports it precisely.
      firstSeenAt: c.postedPrecise && c.postedAt <= now ? c.postedAt : baseline && c.postedAt ? Math.min(c.postedAt, now) : now,
      lastSeenAt: now,
      status: 'open',
      closedAt: null,
      sources: [source.ats],
      primary: source.ats,
      rank: sourceRank(source.ats),
      desc: false,
      // baseline = we can't truthfully say when this appeared (it predates tracking and has no exact publish time).
      baseline: Boolean((baseline && !c.postedPrecise) || stale),
    };
    byId.set(job.id, job);
    index(job);
    created.push(job);
    // A source's first scan never notifies, even for postings with exact timestamps.
    if (baseline) quiet.add(job.id);
    return job;
  }

  function merge(job, c, source) {
    const rank = sourceRank(source.ats);
    const previousRank = job.rank ?? sourceRank(job.primary);
    if (rank >= previousRank) {
      Object.assign(job, { title: c.title, url: c.url, rank, primary: source.ats });
    }
    // Search cards sometimes list only the first office for a multi-city role.
    if (c.locations.length) {
      job.locations = job.sources.length === 1 && job.primary === source.ats && job.sources[0] === source.ats
        ? c.locations
        : [...new Set([...job.locations, ...c.locations])];
    }
    if (c.id !== job.id && !(job.altIds || []).includes(c.id)) {
      (job.altIds ??= []).push(c.id);
      alias.set(c.id, job.id);
    }
    if (!job.sources.includes(source.ats)) job.sources.push(source.ats);
    job.terms = sortTerms([...job.terms, ...c.terms]);
    job.duration ||= c.duration;
    if (c.pay && (rank >= previousRank || !job.pay)) job.pay = c.pay;
    // A community feed can timestamp its own submission weeks after the employer posted.
    const from = isEmployer(source.ats) ? 'employer' : 'feed';
    const current = postedFrom(job);
    if (c.postedAt && (!job.postedAt || (from === 'employer' && current === 'feed') ||
        (from === current && c.postedPrecise && (!job.postedPrecise || c.postedAt < job.postedAt)))) {
      job.postedAt = c.postedAt;
      job.postedPrecise = c.postedPrecise;
      job.postedFrom = from;
      if (now - c.postedAt > STALE_MS && created.includes(job)) job.baseline = true;
    }
    job.lastSeenAt = now;
    if (job.status === 'closed') Object.assign(job, { status: 'open', closedAt: null });
  }

  return {
    get,
    jobs: () => [...byId.values()],
    descriptions,
    created,

    /** partial: the source was interrupted, so postings missing from this batch prove nothing. */
    ingest(source, postings, { baseline = false, partial = false } = {}) {
      const touched = new Set();
      const holdMs = (source.adapter?.holdDays || 0) * DAY;
      const sightings = holdMs ? (state.sightings[source.id] ??= {}) : null;
      // Direct boards can have distinct applications for the same title and city.
      const batch = new Map();
      for (const c of postings) {
        const dupKey = `${fingerprint(c.company, c.title)}|${c.locations.map((l) => l.toLowerCase()).sort().join(';')}`;
        let job = get(c.id) || (AGGREGATORS.has(source.ats) && batch.get(dupKey)) || find(c, source.id);
        if (job) merge(job, c, source);
        else job = create(c, source, baseline);
        batch.set(dupKey, job);
        if (c.description && !job.desc) this.setDescription(job.id, c.description);
        (state.seen[job.id] ??= {})[source.id] = 0;
        if (sightings) sightings[job.id] = now;
        touched.add(job.id);
      }
      if (partial) return;
      for (const [jobId, seenBy] of Object.entries(state.seen)) {
        if (seenBy[source.id] === undefined || touched.has(jobId)) continue;
        if (sightings && now - (sightings[jobId] ?? 0) < holdMs) continue;
        seenBy[source.id] += 1;
        if (seenBy[source.id] >= prefs.closeAfterMisses) {
          delete seenBy[source.id];
          if (sightings) delete sightings[jobId];
        }
      }
    },

    setDescription(id, text) {
      const job = get(id);
      if (!job || !text) return;
      const pay = job.pay ? null : extractPay(text);
      if (pay) job.pay = pay;
      descriptions.set(job.id, truncate(text, prefs.maxDescriptionChars));
      job.desc = true;
      if (!job.terms.length) job.terms = detectTerms(job.title, text);
      job.duration ||= detectDuration(text.slice(0, 3000));
    },

    /** Re-reads pay from a stored description so parser improvements reach postings already on file. */
    refreshPay(id, text) {
      const job = get(id);
      const pay = job && !job.pay && extractPay(text);
      if (pay) job.pay = pay;
    },

    /** Applies details read from the employer's own page to a posting found through a feed. */
    enrich(id, { description, postedAt, postedPrecise = false, pay } = {}) {
      const job = get(id);
      if (!job) return false;
      if (pay) job.pay = pay;
      this.setDescription(job.id, description);
      if (postedAt && postedFrom(job) !== 'employer' && postedAt <= now + DAY && postedAt > now - 3 * 365 * DAY) {
        Object.assign(job, { postedAt, postedPrecise, postedFrom: 'employer' });
      }
      return Boolean(description || pay);
    },

    markSuccess(source, { count, durationMs }) {
      const prev = state.sources[source.id] || {};
      state.sources[source.id] = {
        ...prev,
        initializedAt: prev.initializedAt || now,
        lastAttemptAt: now,
        lastSuccessAt: now,
        lastError: null,
        consecutiveFailures: 0,
        throttledUntil: null,
        challenged: false,
        count,
        durationMs,
      };
    },

    markFailure(source, error, { partialCount = null } = {}) {
      const prev = state.sources[source.id] || {};
      const throttled = error?.status === 429;
      state.sources[source.id] = {
        ...prev,
        lastAttemptAt: now,
        lastError: String(error?.message || error).slice(0, 300),
        consecutiveFailures: (prev.consecutiveFailures || 0) + 1,
        throttledUntil: throttled ? now + Math.max(error.retryAfterMs || 0, 20 * 60000) : null,
        challenged: Boolean(error?.challenged),
        ...(partialCount === null ? {} : { partialAt: now, count: Math.max(partialCount, prev.count || 0) }),
      };
    },

    refreshDerived() {
      for (const job of byId.values()) {
        const company = companies.resolve(job.company);
        Object.assign(job, { tier: company.tier, domain: company.domain, regions: classifyLocations(job.locations), spec: specialization(job.title) });
        job.relevant = isRelevant(job, prefs);
        if (job.postedAt) job.postedFrom = postedFrom(job);
      }
    },

    finalize(activeSourceIds) {
      this.refreshDerived();
      const dropped = [];
      for (const [jobId, seenBy] of Object.entries(state.seen)) {
        if (!byId.has(jobId)) {
          delete state.seen[jobId];
          continue;
        }
        for (const sid of Object.keys(seenBy)) if (!activeSourceIds.has(sid)) delete seenBy[sid];
      }
      for (const [sid, bySource] of Object.entries(state.sightings)) {
        if (!activeSourceIds.has(sid)) {
          delete state.sightings[sid];
          continue;
        }
        for (const jobId of Object.keys(bySource)) if (state.seen[jobId]?.[sid] === undefined) delete bySource[jobId];
      }
      for (const job of [...byId.values()]) {
        const seenBy = state.seen[job.id] || {};
        if (job.status === 'open' && Object.keys(seenBy).length === 0) Object.assign(job, { status: 'closed', closedAt: now });
        const expired =
          (job.status === 'closed' && now - job.closedAt > prefs.keepClosedDays * DAY) ||
          now - job.lastSeenAt > prefs.dropUnseenDays * DAY;
        if (expired) {
          byId.delete(job.id);
          delete state.seen[job.id];
          descriptions.delete(job.id);
          dropped.push(job);
        }
      }
      const jobs = [...byId.values()].sort((a, b) => b.firstSeenAt - a.firstSeenAt);
      const kept = created.filter((j) => byId.has(j.id));
      return { jobs, state, created: kept, notifiable: kept.filter((j) => !j.baseline && !quiet.has(j.id) && j.relevant), dropped };
    },
  };
}
