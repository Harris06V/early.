import { readFileSync } from 'node:fs';

const SUFFIXES = /\b(inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|technologies|technology|group|holdings|plc|industries|the|usa|us|canada)\b/g;

export function companyKey(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[.,'’()]/g, '')
    .replace(SUFFIXES, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function loadCompanies(path) {
  const { companies } = JSON.parse(readFileSync(path, 'utf8'));
  const byKey = new Map();
  const sources = [];
  for (const [name, info] of Object.entries(companies)) {
    const entry = { name, tier: info.tier || null, domain: info.domain || null };
    for (const alias of [name, ...(info.aliases || [])]) byKey.set(companyKey(alias), entry);
    for (const source of info.sources || []) sources.push({ ...source, company: name });
  }
  return {
    sources,
    entries: [...new Set(byKey.values())],
    /** Resolves a raw company name to its configured canonical entry (or a bare one). */
    resolve(rawName) {
      const key = companyKey(rawName);
      return byKey.get(key) || { name: String(rawName || '').trim(), tier: null, domain: null };
    },
  };
}
