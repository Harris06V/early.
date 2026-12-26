const USER_AGENT = 'early-internship-tracker/1.0 (+https://github.com/; personal job monitor)';

export class HttpError extends Error {
  constructor(status, url, retryAfterMs = null) {
    super(`HTTP ${status} for ${new URL(url).hostname}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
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

/**
 * fetch + JSON with timeout and bounded exponential backoff on 5xx / network errors.
 * 429s are retried once (honouring Retry-After when short) and then surfaced so the
 * caller can back the whole source off instead of hammering it.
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
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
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
      const error = new HttpError(res.status, url, retryAfterMs);
      const retryable = res.status >= 500 || (res.status === 429 && attempt === 0 && (retryAfterMs ?? 0) <= 5000);
      if (!retryable || attempt === retries) throw error;
      lastError = error;
      await sleep(retryAfterMs ?? backoff(attempt));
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
