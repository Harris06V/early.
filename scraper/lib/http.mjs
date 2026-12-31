const USER_AGENT = 'early-internship-tracker/1.0 (+https://github.com/; personal job monitor)';

export class HttpError extends Error {
  constructor(status, url, { retryAfterMs = null, challenged = false } = {}) {
    super(`${challenged ? `Bot check (HTTP ${status})` : `HTTP ${status}`} for ${new URL(url).hostname}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    // Cloudflare answers some automated visits with a challenge page and a 429, which is not a quota.
    this.challenged = challenged;
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

/** Minimum gap between requests to APIs that serve many employers, so adding boards never means a burst. */
const HOST_GAP_MS = {
  'boards-api.greenhouse.io': 130,
  'api.lever.co': 130,
  'api.ashbyhq.com': 150,
  'api.rippling.com': 250,
  'api.smartrecruiters.com': 200,
  'apply.workable.com': 2500,
};
/** A shared API that answers 429 is left alone this long by every caller, unless it names a time. */
const HOST_PAUSE_MS = 12000;
const MAX_HOST_PAUSE_MS = 60000;
const nextTurn = new Map();

async function takeTurn(host) {
  const gap = HOST_GAP_MS[host];
  if (!gap) return;
  // Re-check after waiting: another request may have paused the host in the meantime.
  for (;;) {
    const at = nextTurn.get(host) || 0;
    if (at <= Date.now()) break;
    await sleep(at - Date.now());
  }
  nextTurn.set(host, Date.now() + gap);
}

/**
 * fetch + JSON with timeout and bounded exponential backoff on 5xx / network errors.
 * 429s are retried once (honouring Retry-After when short) and then surfaced so the
 * caller can back the whole source off instead of hammering it. Bot checks are never retried here.
 */
export function fetchJson(url, options = {}) {
  return fetchWithRetry(url, { accept: 'application/json', ...options }, (res) => res.json());
}

/** Same retry semantics as fetchJson, for HTML/XML pages. */
export function fetchText(url, options = {}) {
  return fetchWithRetry(url, { accept: 'text/html,application/xhtml+xml', ...options }, (res) => res.text());
}

async function fetchWithRetry(url, { method = 'GET', body, headers = {}, accept, timeoutMs = 25000, retries = 2, onResponse, redirect = 'follow' }, read) {
  let lastError;
  const { hostname } = new URL(url);
  const paced = hostname in HOST_GAP_MS;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await takeTurn(hostname);
      const res = await fetch(url, {
        method,
        redirect,
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        headers: {
          'user-agent': USER_AGENT,
          accept,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      onResponse?.(res);
      if (res.ok) return await read(res);

      const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
      const challenged = res.headers.get('cf-mitigated') === 'challenge';
      const error = new HttpError(res.status, url, { retryAfterMs, challenged });
      if (paced && res.status === 429) nextTurn.set(hostname, Date.now() + Math.min(retryAfterMs || HOST_PAUSE_MS, MAX_HOST_PAUSE_MS));
      const patience = paced ? MAX_HOST_PAUSE_MS : 5000;
      const retryable = !challenged && (res.status >= 500 || (res.status === 429 && attempt === 0 && (retryAfterMs ?? 0) <= patience));
      if (!retryable || attempt === retries) throw error;
      lastError = error;
      if (!paced || res.status !== 429) await sleep(retryAfterMs ?? backoff(attempt));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      lastError = error;
      if (attempt === retries) break;
      await sleep(backoff(attempt));
    }
  }
  throw lastError;
}

function backoff(attempt) {
  return 800 * 2 ** attempt + Math.random() * 400;
}

export async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
