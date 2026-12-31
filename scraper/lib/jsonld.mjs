import { htmlToText } from './text.mjs';
import { normalizePay, payPeriod } from './pay.mjs';

function* nodes(value) {
  if (Array.isArray(value)) for (const v of value) yield* nodes(v);
  else if (value && typeof value === 'object') {
    yield value;
    if (value['@graph']) yield* nodes(value['@graph']);
  }
}

/** A value without a time zone is the employer's calendar day, not an instant. */
export function parsePostedDate(raw) {
  const s = String(raw || '').trim();
  const day = s.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!day) return { postedAt: null, postedPrecise: false };
  const zoned = /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/.test(s) && !/T00:00(?::00(?:\.0+)?)?(?:Z|\+00:?00)$/.test(s);
  return { postedAt: Date.parse(zoned ? s : `${day}T00:00:00Z`) || null, postedPrecise: zoned };
}

/** Reads the schema.org JobPosting that career pages embed for search engines. */
export function jobPostingFromHtml(html) {
  for (const [, body] of String(html || '').matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {
      // Some sites leave raw line breaks inside JSON strings.
      data = JSON.parse(body.replace(/[\u0000-\u001f]+/g, ' '));
    } catch {
      continue;
    }
    for (const node of nodes(data)) {
      if (![node['@type']].flat().includes('JobPosting')) continue;
      const salary = [node.baseSalary].flat()[0];
      const value = salary?.value;
      return {
        description: htmlToText(node.description),
        ...parsePostedDate(node.datePosted),
        pay: salary
          ? normalizePay({
              min: value?.minValue ?? value?.value ?? value,
              max: value?.maxValue ?? value?.value ?? value,
              currency: salary.currency || value?.currency,
              period: payPeriod(value?.unitText || salary.unitText),
            })
          : null,
      };
    }
  }
  return null;
}
