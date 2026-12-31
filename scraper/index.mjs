#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCompanies } from './lib/companies.mjs';
import { createStore, normalizePosting } from './lib/pipeline.mjs';
import { createEnricher } from './lib/enrich.mjs';
import { notify } from './lib/notify.mjs';
import { mapPool, sleep } from './lib/http.mjs';
import { safeFileId } from './lib/ids.mjs';
import { buildSourceList } from './sources/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_VERSION = 1;
const MINUTE = 60000;
/** Minutes into a scan at which each stage stops, so results always publish before the Actions timeout. */
const STOP = { boards: 13, retries: 17 };
/** Waits before going back to a board that answered 429. Bot checks usually clear within minutes. */
const RETRY_WAITS = [2.5 * MINUTE, 4 * MINUTE];
/** Requests in flight per job board system. */
const PER_SYSTEM = 5;

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: join(ROOT, 'data') },
    only: { type: 'string' },
    'no-notify': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
  },
});

const log = (...m) => console.log(...m);
const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback);

function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/?$/, '/');
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) return null;
  const [owner, name] = repo.split('/');
  return name.toLowerCase() === `${owner.toLowerCase()}.github.io` ? `https://${name}/` : `https://${owner}.github.io/${name}/`;
}

function isDue(source, info, now) {
  if (args.force || !info) return true;
  if (info.throttledUntil && now < info.throttledUntil) return false;
  const every = (source.everyMinutes ?? source.adapter.everyMinutes) * 60000;
  // Failing sources retry with backoff (capped at 1h) so one dead board doesn't cost time every run.
  const backoff = info.consecutiveFailures ? Math.min(60, 5 * 2 ** (info.consecutiveFailures - 1)) * 60000 : 0;
  return now - (info.lastAttemptAt || 0) >= Math.max(every, backoff) - 30000;
}

async function main() {
  const started = Date.now();
  const outDir = resolve(args.out);
  mkdirSync(join(outDir, 'desc'), { recursive: true });

  const prefs = readJson(join(ROOT, 'config', 'preferences.json'));
  const companies = loadCompanies(join(ROOT, 'config', 'companies.json'));
  const sources = buildSourceList(companies.sources);

  const previous = readJson(join(outDir, 'jobs.json'), { jobs: [] });
  const state = readJson(join(outDir, 'state.json'), { version: SCHEMA_VERSION });
  const firstRun = !previous.jobs.length;
  const store = createStore({ jobs: previous.jobs, state, prefs, companies, now: started });
  const past = (minutes) => Date.now() - started > minutes * MINUTE;

  const checkpoints = new Map();
  const ctx = {
    prefs,
    log,
    known: (id) => store.get(id),
    hasDescription: (id) => Boolean(store.get(id)?.desc),
    checkpoint: (id) => {
      if (!checkpoints.has(id)) checkpoints.set(id, new Map());
      return checkpoints.get(id);
    },
  };

  /** Returns true when the source answered 429 and deserves another turn later in this scan. */
  async function run(source, { retryable = false } = {}) {
    const t0 = Date.now();
    const baseline = !state.sources?.[source.id]?.initializedAt;
    const ingest = (raw, options) => {
      const postings = raw.map((p) => normalizePosting(p, source, companies, prefs)).filter(Boolean);
      store.ingest(source, postings, { baseline, ...options });
      return postings.length;
    };
    try {
      const count = ingest(await source.adapter.fetch(source, ctx));
      store.markSuccess(source, { count, durationMs: Date.now() - t0 });
      log(`✓ ${source.id.padEnd(42)} ${String(count).padStart(4)} relevant-format postings  ${Date.now() - t0}ms${baseline ? '  (baseline)' : ''}`);
      checkpoints.delete(source.id);
    } catch (error) {
      if (error.status === 429 && retryable) {
        log(`… ${source.id.padEnd(42)} ${error.message}; trying again later in this scan`);
        return true;
      }
      const partialCount = error.partial ? ingest(error.partial, { partial: true }) : null;
      store.markFailure(source, error, { partialCount });
      log(`✗ ${source.id.padEnd(42)} ${error.message}${partialCount ? ` (kept ${partialCount} postings already read)` : ''}`);
    }
    return false;
  }

  const wanted = (s) => (!args.only || s.id.includes(args.only)) && isDue(s, state.sources?.[s.id], started);
  const due = sources.filter(wanted);
  log(`Scanning ${due.length}/${sources.length} sources`);

  const lastSuccess = (s) => state.sources[s.id]?.lastSuccessAt || 0;
  const laneOf = (s) => {
    const { lane, lanes = 1 } = s.adapter;
    if (lanes === 1) return lane;
    const host = new URL(s.url).hostname;
    return `${lane}-${[...host].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % lanes}`;
  };

  async function runLane(lane) {
    // Boards that have gone longest without a full read go first.
    lane.sort((a, b) => lastSuccess(a) - lastSuccess(b));
    let queue = [];
    let refusedAt = 0;
    for (const [i, source] of lane.entries()) {
      if (process.env.GITHUB_ACTIONS && past(STOP.boards)) {
        log(`::warning::Deferring ${lane.length - i} ${source.adapter.lane} boards to the next scan, starting at ${source.id}`);
        break;
      }
      if (refusedAt && source.adapter.sharedHost) queue.push({ source, at: refusedAt });
      else if (await run(source, { retryable: true })) queue.push({ source, at: (refusedAt = Date.now()) });
    }
    for (const [i, wait] of RETRY_WAITS.entries()) {
      const again = [];
      for (const { source, at } of queue) {
        const ready = at + wait;
        const inTime = ready - started < STOP.retries * MINUTE;
        if (inTime) await sleep(Math.max(0, ready - Date.now()));
        // The last attempt records the outcome and keeps whatever pages were read.
        const last = i === RETRY_WAITS.length - 1 || !inTime;
        if (await run(source, { retryable: !last })) again.push({ source, at: Date.now() });
      }
      queue = again;
    }
  }

  const lanes = Object.values(Object.groupBy(due.filter((s) => s.adapter.lane), laneOf));
  const systems = Object.values(Object.groupBy(due.filter((s) => !s.adapter.lane), (s) => s.ats));
  await Promise.all([
    ...systems.map((group) => mapPool(group, PER_SYSTEM, (s) => run(s))),
    ...lanes.map(runLane),
  ]);

  // Pay detection improves over time, so re-read stored descriptions that have none yet.
  for (const job of store.jobs()) {
    const file = join(outDir, 'desc', `${safeFileId(job.id)}.json`);
    if (job.desc && !job.pay && !store.descriptions.has(job.id) && existsSync(file)) store.refreshPay(job.id, readJson(file).text);
  }

  // Fill in descriptions for aggregator-only postings (relevant first, newest first, bounded per run).
  store.refreshDerived();
  const enrich = createEnricher(log, companies.sources);
  const pending = store
    .jobs()
    .filter((j) => j.status === 'open' && !j.desc && /^(gh|lever|ashby|wd):/.test(j.id))
    .sort((a, b) => Number(b.relevant) - Number(a.relevant) || b.firstSeenAt - a.firstSeenAt)
    .slice(0, Date.now() - started > 14 * 60000 ? 0 : prefs.enrichPerRun);
  const [wdPending, otherPending] = [pending.filter((j) => j.id.startsWith('wd:')), pending.filter((j) => !j.id.startsWith('wd:'))];
  let enriched = 0;
  const apply = async (job) => {
    const text = await enrich(job);
    if (text) {
      store.setDescription(job.id, text);
      enriched++;
    }
  };
  await Promise.all([mapPool(otherPending, 6, apply), (async () => { for (const j of wdPending.slice(0, 10)) await apply(j); })()]);

  const { jobs, created, notifiable: fresh, dropped } = store.finalize(new Set(sources.map((s) => s.id)));

  for (const [id, text] of store.descriptions) {
    writeFileSync(join(outDir, 'desc', `${safeFileId(id)}.json`), JSON.stringify({ id, text, fetchedAt: started }));
  }
  for (const job of dropped) rmSync(join(outDir, 'desc', `${safeFileId(job.id)}.json`), { force: true });

  const sourceSummary = sources.map((s) => {
    const info = state.sources[s.id] || {};
    return {
      id: s.id,
      ats: s.ats,
      company: s.company,
      label: s.adapter.label,
      lastSuccessAt: info.lastSuccessAt || null,
      lastAttemptAt: info.lastAttemptAt || null,
      lastError: info.lastError || null,
      consecutiveFailures: info.consecutiveFailures || 0,
      throttledUntil: info.throttledUntil || null,
      ...(info.challenged ? { challenged: true } : {}),
      ...(info.partialAt && info.partialAt === info.lastAttemptAt && info.lastError ? { partial: true } : {}),
      count: info.count ?? null,
    };
  });

  const output = {
    version: SCHEMA_VERSION,
    generatedAt: Date.now(),
    scanStartedAt: started,
    scanDurationMs: Date.now() - started,
    counts: { open: jobs.filter((j) => j.status === 'open').length, relevant: jobs.filter((j) => j.status === 'open' && j.relevant).length },
    sources: sourceSummary,
    jobs: jobs.map(({ rank, ...job }) => job),
  };
  writeFileSync(join(outDir, 'jobs.json'), JSON.stringify(output));
  state.version = SCHEMA_VERSION;
  writeFileSync(join(outDir, 'state.json'), JSON.stringify(state));
  const overdue = sourceSummary.filter((s) => !s.lastSuccessAt || output.generatedAt - s.lastSuccessAt > 3600000);
  if (!args.only && overdue.length) log(`::warning::No successful scan within an hour: ${overdue.map((s) => s.id).join(', ')}`);

  log(`\n${output.counts.open} open (${output.counts.relevant} for you) · ${created.length} new · ${fresh.length} notify-worthy · ${enriched} enriched · ${dropped.length} pruned · ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (!args['no-notify'] && !firstRun && fresh.length) await notify(fresh, { siteUrl: siteUrl(), log });

  const attempted = sources.filter((s) => state.sources[s.id]?.lastAttemptAt === started).length;
  const failed = sources.filter((s) => state.sources[s.id]?.lastAttemptAt === started && state.sources[s.id]?.lastError).length;
  if (attempted && failed === attempted) {
    console.error('Every source failed this run.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
