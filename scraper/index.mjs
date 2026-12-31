#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCompanies } from './lib/companies.mjs';
import { createStore, normalizePosting } from './lib/pipeline.mjs';
import { createEnricher } from './lib/enrich.mjs';
import { notify } from './lib/notify.mjs';
import { mapPool } from './lib/http.mjs';
import { safeFileId } from './lib/ids.mjs';
import { buildSourceList } from './sources/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_VERSION = 1;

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

  const ctx = {
    prefs,
    log,
    known: (id) => store.get(id),
    hasDescription: (id) => Boolean(store.get(id)?.desc),
  };

  const due = sources.filter((s) => (!args.only || s.id.includes(args.only)) && isDue(s, state.sources?.[s.id], started));
  log(`Scanning ${due.length}/${sources.length} sources`);

  async function run(source) {
    const t0 = Date.now();
    try {
      const raw = await source.adapter.fetch(source, ctx);
      const postings = raw.map((p) => normalizePosting(p, source, companies, prefs)).filter(Boolean);
      const baseline = !state.sources?.[source.id]?.initializedAt;
      store.ingest(source, postings, { baseline });
      store.markSuccess(source, { count: postings.length, durationMs: Date.now() - t0 });
      log(`✓ ${source.id.padEnd(42)} ${String(postings.length).padStart(4)} relevant-format postings  ${Date.now() - t0}ms${baseline ? '  (baseline)' : ''}`);
    } catch (error) {
      store.markFailure(source, error);
      log(`✗ ${source.id.padEnd(42)} ${error.message}`);
    }
  }

  const parallel = due.filter((s) => !s.adapter.lane);
  const lanes = Object.values(Object.groupBy(due.filter((s) => s.adapter.lane), (s) => s.adapter.lane));
  await Promise.all([
    mapPool(parallel, 8, run),
    ...lanes.map(async (lane) => {
      // Leave room to publish even if slow boards consume most of the Actions timeout.
      lane.sort((a, b) => (state.sources[a.id]?.lastAttemptAt || 0) - (state.sources[b.id]?.lastAttemptAt || 0));
      for (const source of lane) {
        if (process.env.GITHUB_ACTIONS && Date.now() - started > 16 * 60000) {
          log(`::warning::Deferring ${source.id} and remaining ${source.adapter.lane} boards to the next scan`);
          break;
        }
        await run(source);
      }
    }),
  ]);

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

  // Pay detection improves over time, so re-read stored descriptions that have none yet.
  for (const job of store.jobs()) {
    const file = join(outDir, 'desc', `${safeFileId(job.id)}.json`);
    if (job.desc && !job.pay && !store.descriptions.has(job.id) && existsSync(file)) store.refreshPay(job.id, readJson(file).text);
  }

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

  const attempted = due.filter((s) => state.sources[s.id]?.lastAttemptAt === started).length;
  const failed = due.filter((s) => state.sources[s.id]?.lastAttemptAt === started && state.sources[s.id]?.lastError).length;
  if (attempted && failed === attempted) {
    console.error('Every source failed this run.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
