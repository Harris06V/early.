#!/usr/bin/env node
// Usage: npm run verify -- <ats> <slug|url> [Company Name]
//   npm run verify -- greenhouse stripe
//   npm run verify -- workday https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite NVIDIA
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCompanies } from './lib/companies.mjs';
import { normalizePosting, isRelevant } from './lib/pipeline.mjs';
import { ADAPTERS } from './sources/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [ats, ref, ...nameParts] = process.argv.slice(2);
if (!ADAPTERS[ats]) {
  console.error(`Usage: npm run verify -- <${Object.keys(ADAPTERS).join('|')}> <slug|url> [Company]`);
  process.exit(1);
}

const prefs = JSON.parse(readFileSync(join(ROOT, 'config', 'preferences.json'), 'utf8'));
const companies = loadCompanies(join(ROOT, 'config', 'companies.json'));
const source = { ats, slug: ref, url: ref, company: nameParts.join(' ') || ref };
const ctx = { prefs, log: console.log, known: () => null, hasDescription: () => false };

const started = Date.now();
const raw = await ADAPTERS[ats].fetch(source, ctx);
const postings = raw.map((p) => normalizePosting(p, source, companies, prefs)).filter(Boolean);
console.log(`\n${raw.length} postings returned, ${postings.length} are in-scope SWE internships (${Date.now() - started}ms)\n`);
for (const p of postings.slice(0, 40)) {
  const flag = isRelevant(p, prefs) ? '★' : ' ';
  console.log(`${flag} ${p.title}  ·  ${p.locations.join(' / ') || '—'}  [${p.regions.join(',')}]  ${p.terms.join(', ')}  ${p.description ? `(${p.description.length} chars)` : '(no description)'}`);
}
