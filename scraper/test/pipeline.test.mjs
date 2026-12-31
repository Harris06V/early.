import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, normalizePosting } from '../lib/pipeline.mjs';

const prefs = {
  homeRegions: ['gta', 'ontario', 'remote_ca'],
  relocateRegions: ['canada', 'us', 'remote_us', 'remote'],
  relocateTiers: ['top', 'strong'],
  includePhD: false,
  closeAfterMisses: 2,
  keepClosedDays: 14,
  dropUnseenDays: 45,
  maxDescriptionChars: 14000,
};
const companies = {
  resolve: (name) => ({ Stripe: { name: 'Stripe', tier: 'top', domain: 'stripe.com' } })[name] || { name, tier: null, domain: null },
};
const gh = { id: 'greenhouse:stripe', ats: 'greenhouse', company: 'Stripe' };
const simplify = { id: 'simplify', ats: 'simplify', company: null };
const HOUR = 3600000;

const posting = (overrides = {}) =>
  normalizePosting(
    { id: 'gh:1', title: 'Software Engineer Intern', url: 'https://boards.greenhouse.io/stripe/jobs/1', locations: ['Toronto, ON'], ...overrides },
    gh,
    companies,
    prefs,
  );

test('filters out-of-scope postings', () => {
  assert.equal(posting({ title: 'Senior Software Engineer' }), null);
  assert.equal(posting({ title: 'Marketing Intern' }), null);
  assert.equal(posting({ locations: ['London, UK'] }), null);
  assert.equal(posting({ title: 'PhD Software Intern' }), null);
});

test('relevance: local for anyone, far away only for tiered companies', () => {
  const store = createStore({ prefs, companies, now: 1e12 });
  store.ingest(gh, [posting(), posting({ id: 'gh:2', locations: ['Seattle, WA'] })]);
  store.ingest(simplify, [
    normalizePosting({ id: 'simplify:a', company: 'Tiny Co', title: 'Software Intern', url: 'https://tiny.co/a', locations: ['Austin, TX'], internHint: true }, simplify, companies, prefs),
    normalizePosting({ id: 'simplify:b', company: 'Tiny Co', title: 'Software Intern', url: 'https://tiny.co/b', locations: ['Markham, ON'], internHint: true }, simplify, companies, prefs),
  ]);
  const { jobs } = store.finalize(new Set([gh.id, simplify.id]));
  const rel = Object.fromEntries(jobs.map((j) => [j.id, j.relevant]));
  assert.deepEqual(rel, { 'gh:1': true, 'gh:2': true, 'simplify:a': false, 'simplify:b': true });
});

test('dedupes across sources by canonical id and by fingerprint', () => {
  const now = 1e12;
  const store = createStore({ prefs, companies, now });
  store.ingest(simplify, [
    normalizePosting({ id: 'gh:1', company: 'Stripe', title: 'Software Engineer Intern', url: 'https://boards.greenhouse.io/stripe/jobs/1', locations: ['Toronto, ON, Canada'], internHint: true, postedAt: now - HOUR, postedPrecise: true }, simplify, companies, prefs),
    normalizePosting({ id: 'simplify:x', company: 'Stripe', title: 'Backend Intern (Summer 2027)', url: 'https://stripe.com/careers/x', locations: ['Toronto, ON'], internHint: true }, simplify, companies, prefs),
  ]);
  store.ingest(gh, [posting(), posting({ id: 'gh:9', title: 'Backend Intern', url: 'https://boards.greenhouse.io/stripe/jobs/9', description: 'desc' })]);
  const { jobs } = store.finalize(new Set([gh.id, simplify.id]));
  assert.equal(jobs.length, 2);
  const a = jobs.find((j) => j.id === 'gh:1');
  assert.deepEqual(a.sources.sort(), ['greenhouse', 'simplify']);
  assert.equal(a.firstSeenAt, now - HOUR);
  const b = jobs.find((j) => j.id === 'simplify:x');
  assert.ok(b.altIds.includes('gh:9'));
  assert.equal(b.primary, 'greenhouse');
  assert.equal(b.desc, true);
});

test('closes only after consecutive misses from successful scans, reopens if it returns', () => {
  const state = {};
  let jobs = [];
  const run = (now, list) => {
    const store = createStore({ jobs, state, prefs, companies, now });
    store.ingest(gh, list);
    store.markSuccess(gh, { count: list.length, durationMs: 1 });
    jobs = store.finalize(new Set([gh.id])).jobs;
    return jobs[0];
  };
  assert.equal(run(1, [posting()]).status, 'open');
  assert.equal(run(2, []).status, 'open');
  const closed = run(3, []);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.closedAt, 3);
  assert.equal(run(4, [posting()]).status, 'open');
});

test('sources with holdDays keep unlisted jobs open until the hold expires', () => {
  const linkedin = { id: 'linkedin', ats: 'linkedin', company: null, adapter: { holdDays: 21 } };
  const li = normalizePosting({ id: 'li:1', company: 'X', title: 'Software Intern', url: 'https://www.linkedin.com/jobs/view/1/', locations: ['Toronto, ON'] }, linkedin, companies, prefs);
  const state = {};
  let jobs = [];
  const run = (now, list) => {
    const store = createStore({ jobs, state, prefs, companies, now });
    store.ingest(linkedin, list);
    jobs = store.finalize(new Set([linkedin.id])).jobs;
    return jobs[0];
  };
  const DAY = 24 * HOUR;
  assert.equal(run(DAY, [li]).status, 'open');
  assert.equal(run(2 * DAY, []).status, 'open');
  assert.equal(run(20 * DAY, []).status, 'open');
  assert.equal(run(23 * DAY, []).status, 'open');
  assert.equal(run(23 * DAY + 1, []).status, 'closed');
  assert.deepEqual(state.sightings.linkedin, {});
});

test('baseline sources and stale re-lists do not count as new', () => {
  const now = 1e12;
  const store = createStore({ prefs, companies, now });
  store.ingest(gh, [posting()], { baseline: true });
  store.ingest(simplify, [
    normalizePosting({ id: 'simplify:old', company: 'X', title: 'Software Intern', url: 'https://x.co', locations: ['Toronto'], internHint: true, postedAt: now - 200 * HOUR, postedPrecise: true }, simplify, companies, prefs),
    normalizePosting({ id: 'simplify:new', company: 'X', title: 'Data Intern', url: 'https://x.co/2', locations: ['Toronto'], internHint: true, postedAt: now - 0.2 * HOUR, postedPrecise: true }, simplify, companies, prefs),
  ]);
  const { created, notifiable } = store.finalize(new Set([gh.id, simplify.id]));
  assert.deepEqual(notifiable.map((j) => j.id), ['simplify:new']);
  assert.equal(created.find((j) => j.id === 'gh:1').baseline, true);
});

test('a first scan never notifies, but exact publish times are shown truthfully', () => {
  const now = 1e12;
  const store = createStore({ prefs, companies, now });
  store.ingest(simplify, [
    normalizePosting({ id: 'simplify:a', company: 'X', title: 'Software Intern', url: 'https://x.co', locations: ['Toronto'], internHint: true, postedAt: now - 0.5 * HOUR, postedPrecise: true }, simplify, companies, prefs),
  ], { baseline: true });
  const { jobs, notifiable } = store.finalize(new Set([simplify.id]));
  assert.equal(notifiable.length, 0);
  assert.equal(jobs[0].baseline, false);
  assert.equal(jobs[0].firstSeenAt, now - 0.5 * HOUR);
});

test('distinct direct applications with identical titles and cities stay visible', () => {
  const store = createStore({ prefs, companies, now: 1 });
  store.ingest(gh, [posting(), posting({ id: 'gh:2' }), posting({ id: 'gh:3', locations: ['Waterloo, ON'] })]);
  assert.equal(store.finalize(new Set([gh.id])).jobs.length, 3);
});

test('a direct posting corrects late feed dates without losing a saved ID or a Toronto office', () => {
  const now = 1e12;
  const state = {};
  const url = 'https://careers.deloitte.ca/job/Software/123/';
  const store = createStore({ prefs, companies, state, now });
  store.ingest(simplify, [posting({ id: 'simplify:old', url, postedAt: now, postedPrecise: true })]);
  const sf = { id: 'successfactors:careers.deloitte.ca', ats: 'successfactors' };
  store.ingest(sf, [posting({ id: 'sf:careers.deloitte.ca:123', title: 'Software Engineering Intern',
    url, postedAt: now - 200 * HOUR, locations: ['Montreal, QC'] })]);
  const { jobs, notifiable } = store.finalize(new Set([sf.id, simplify.id]));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, 'simplify:old');
  assert.equal(jobs[0].postedAt, now - 200 * HOUR);
  assert.equal(jobs[0].discoveredAt, now);
  assert.ok(jobs[0].regions.includes('gta'));
  assert.equal(notifiable.length, 0);
});

test('an interrupted scan adds postings without closing the ones it did not reach', () => {
  const state = {};
  let jobs = [];
  for (const [now, list, partial] of [[1, [posting()], false], [2, [posting({ id: 'gh:2', title: 'Data Intern' })], true], [3, [], true], [4, [], true]]) {
    const store = createStore({ jobs, state, prefs, companies, now });
    store.ingest(gh, list, { partial });
    jobs = store.finalize(new Set([gh.id])).jobs;
  }
  assert.deepEqual(jobs.map((j) => j.status), ['open', 'open']);
});

test('pay and employer dates found behind a feed link survive the next feed scan', () => {
  const now = 1e12;
  const listed = () => normalizePosting({ id: 'simplify:a', company: 'X', title: 'Software Intern', url: 'https://x.co/a', locations: ['Toronto, ON'], internHint: true, postedAt: now, postedPrecise: true }, simplify, companies, prefs);
  const store = createStore({ prefs, companies, now });
  store.ingest(simplify, [listed()]);
  assert.equal(store.get('simplify:a').postedFrom, 'feed');
  store.enrich('simplify:a', { description: `${'x'.repeat(prefs.maxDescriptionChars)}\nPay: $32 per hour`, postedAt: now - 100 * HOUR });
  store.ingest(simplify, [listed()]);
  const job = store.get('simplify:a');
  assert.deepEqual([job.postedAt, job.postedFrom, job.pay.min], [now - 100 * HOUR, 'employer', 32]);
});

test('boards added for Canadian roles leave out their US ones', () => {
  const learned = { ...gh, canadaOnly: true };
  const raw = { id: 'gh:1', title: 'Software Intern', url: 'https://boards.greenhouse.io/x/jobs/1' };
  assert.equal(normalizePosting({ ...raw, locations: ['Austin, TX'] }, learned, companies, prefs), null);
  assert.ok(normalizePosting({ ...raw, locations: ['Austin, TX', 'Ottawa, ON'] }, learned, companies, prefs));
});
