/** Working hours behind each pay period, used to compare every posting as an hourly rate. */
const HOURS = { hour: 1, day: 8, week: 40, month: 2080 / 12, year: 2080 };
/** Plausible intern pay per period. Anything outside is a typo, a perk, or a company statistic. */
const BOUNDS = { hour: [7, 300], day: [80, 2400], week: [400, 12000], month: [1500, 40000], year: [25000, 500000] };

const PERIODS = [
  ['hour', /(?:\bper|\/|\ban?|\bde l'|\bl')[\s-]*(?:hour|hr|heure|h)\b|\bhourly\b|\bhour\b|\bhoraire\b/gi],
  ['day', /(?:\bper|\/|\ba|\bpar)[\s-]*(?:day|jour)\b|\bdaily\b/gi],
  ['week', /(?:\bper|\/|\ba|\bpar)[\s-]*(?:week|wk|semaine)\b|\bweekly\b/gi],
  ['month', /(?:\bper|\/|\ba|\bpar)[\s-]*(?:month|mo|mois)\b|\bmonthly\b/gi],
  ['year', /(?:\bper|\/|\ba|\bpar)[\s-]*(?:year|yr|annum|an|année)\b|\bannual(?:ly|ized)?\b|\byearly\b|\bannuel(?:le)?\b/gi],
];

const PAY_WORD = /\b(?:pay|paid|salary|salaries|wages?|compensation|rates?|remuneration|earn|base|ranges?|stipends?|salaire|taux)\b|r[ée]mun[ée]ration|\bhourly\b/gi;
const NOT_PAY = /\b(?:relocation|housing|bonus(?:es)?|sign(?:ing)?[- ]?on|equity|revenue|rais(?:ed|ing)|valu(?:ation|ed)|fund(?:ing|s|ed)?|donat\w+|match\w*|reimburse\w*|budget|allowance|assets|savings?|scholarships?|tuition|awards?|prizes?|meals?|lunch|credits?|gift|discounts?|invest(?:ed|ment|ments)?|sales)\b/gi;
const NOT_PAY_AFTER = /^[\s/-]*(?:(?:per|an?|one-time|usd|cad|monthly|weekly|annual|annually|month|week|year|toward|towards|for)[\s/-]+){0,4}(?:stipend|relocation|housing|bonus|sign(?:ing)?[- ]?on|allowance|reimburse|budget|credit|awards?\b(?!-)|scholarship|in (?:revenue|funding|assets|savings))/i;

const MONEY = /(?:\b(CAD|USD|CDN|CA|US|C)\s?)?(\$)?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d{1,2})?)(?![\d])\s?(k\b)?(?:\s?(\$)(?!\s?\d))?(?:\s?(CAD|USD|CDN)\b)?/gi;
const LARGE_UNIT = /^\s?\+?\s?(?:m|b|bn|mm|mn|million|billion|trillion)\b|^\s?%/i;
const RANGE_GAP = /^\s*(?:(?:\/|per|an)\s*(?:hour|hr|h|year|month|week)\.?\s*)?(?:-{1,3}|to|and|à|et)\s*$/i;

const round = (n) => Math.round(n * 100) / 100;
const currencyCode = (raw) => (/^(?:cad|cdn|ca|c)$/i.test(raw || '') ? 'CAD' : /^(?:usd|us)$/i.test(raw || '') ? 'USD' : null);
const lastIndex = (re, s) => [...s.matchAll(re)].at(-1)?.index ?? -1;
const fits = (period, min, max) => min >= BOUNDS[period][0] && max <= BOUNDS[period][1];
/** The gaps between hourly, monthly and yearly amounts are wide enough to tell them apart without a label. */
const inferPeriod = (min, max) => ['hour', 'year'].find((p) => fits(p, min, max)) || null;

/** Validates raw amounts and adds the hourly equivalent. Returns null when the numbers cannot be pay. */
export function normalizePay({ min, max, currency = null, period = null } = {}) {
  let [lo, hi] = [Number(min) || Number(max), Number(max) || Number(min)];
  if (!(lo > 0 && hi > 0)) return null;
  if (lo > hi) [lo, hi] = [hi, lo];
  const unit = HOURS[period] && fits(period, lo, hi) ? period : inferPeriod(lo, hi);
  if (!unit) return null;
  return {
    min: round(lo),
    max: round(hi),
    period: unit,
    currency: /^[A-Z]{3}$/.test(currency || '') ? currency : null,
    hourlyMin: round(lo / HOURS[unit]),
    hourlyMax: round(hi / HOURS[unit]),
  };
}

function periodsIn(text, { last = false } = {}) {
  return PERIODS.map(([name, re]) => {
    const hits = [...text.matchAll(re)];
    return hits.length ? [name, (last ? hits.at(-1) : hits[0]).index] : null;
  })
    .filter(Boolean)
    .sort((a, b) => (last ? b[1] - a[1] : a[1] - b[1]));
}

function moneyTokens(text) {
  return [...text.matchAll(MONEY)].map((m) => {
    const [raw, prefix, dollar, number, k, dollarAfter, suffix] = m;
    const decimalComma = /^\d+,\d{1,2}$/.test(number);
    const end = m.index + raw.length;
    const bothCurrencies = /^\s?\/\s?(?:CAD|USD)\b/i.test(text.slice(end));
    return {
      start: m.index,
      end,
      value: Number(decimalComma ? number.replace(',', '.') : number.replaceAll(',', '')) * (k ? 1000 : 1),
      k: Boolean(k),
      leading: Boolean(dollar || /^(?:CAD|USD|CDN)$/i.test(prefix || '')),
      trailing: Boolean(dollarAfter || suffix),
      currency: bothCurrencies ? null : currencyCode(suffix) || currencyCode(prefix),
      large: LARGE_UNIT.test(text.slice(end)),
    };
  });
}

/**
 * Finds the advertised pay in a description. Handles ranges, tiers ("$47/hr undergrad, $53/hr grad"),
 * and amounts whose period appears in a heading, and ignores funding rounds, stipends and perks.
 */
export function extractPay(input) {
  const text = String(input || '')
    .replace(/&#xa;|&nbsp;|[\u00a0\u202f\u200b]/gi, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2019/g, "'")
    // French amounts: "58 000 $"
    .replace(/(\d{2,3}) (\d{3})(?=\s?\$)/g, '$1,$2');
  if (!/\$|\b(?:CAD|USD|CDN)\b/i.test(text)) return null;

  const tokens = moneyTokens(text);
  const found = [];
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    let [min, max, end] = [a.value, a.value, a.end];
    let currency = a.currency;
    let marked = a.leading || a.trailing;
    const joined = b && RANGE_GAP.test(text.slice(a.end, b.start)) && (marked || b.trailing);
    const low = joined && b.k && !a.k && a.value < 1000 ? a.value * 1000 : a.value;
    if (joined && low <= b.value && b.value <= low * 8 && !b.large) {
      [min, max, end] = [low, b.value, b.end];
      currency = b.currency || a.currency;
      marked = true;
      i++;
    }
    if (!marked || a.large) continue;

    const before = text.slice(Math.max(0, a.start - 110), a.start);
    const after = text.slice(end, end + 45);
    const payWordAt = lastIndex(PAY_WORD, before);
    if (NOT_PAY_AFTER.test(after) || lastIndex(NOT_PAY, before.slice(-50)) + Math.max(0, before.length - 50) > Math.max(payWordAt, before.length - 51)) continue;

    const near = periodsIn(after.slice(0, 16));
    const labelled = payWordAt >= 0 || after.search(PAY_WORD) >= 0;
    // "109,395.00 USD Annually" and "$94,500-$118,000 CAD" are pay-table formats that need no label.
    const selfEvident = near[0]?.[0] === 'hour' || (currency && (near.length > 0 || joined));
    if (!labelled && !selfEvident) continue;
    const period = [...near, ...periodsIn(before, { last: true }), ...periodsIn(after)].map(([name]) => name).find((name) => fits(name, min, max));
    // A bare stipend amount is a perk or a lump sum; with a period it is the wage.
    if (!period && /\bstipend/i.test(before.slice(-50))) continue;
    const pay = normalizePay({ min, max, currency, period });
    if (pay) found.push({ ...pay, stated: Boolean(period) });
  }
  if (!found.length) return null;

  // An hourly figure is the most useful one for an intern, then any figure with a stated period.
  const best = found.find((p) => p.period === 'hour' && p.stated) || found.find((p) => p.stated) || found[0];
  const tiers = found.filter((p) => p.period === best.period && (!p.currency || !best.currency || p.currency === best.currency) &&
    p.stated === best.stated && p.min >= best.min / 3 && p.max <= best.max * 3);
  return normalizePay({
    min: Math.min(...tiers.map((p) => p.min)),
    max: Math.max(...tiers.map((p) => p.max)),
    currency: tiers.find((p) => p.currency)?.currency,
    period: best.period,
  });
}

/** Merges structured pay components (one per level or office) into a single range. */
export function combinePay(parts) {
  const valid = parts.map(normalizePay).filter(Boolean);
  const local = valid.filter((p) => p.currency === 'CAD' || p.currency === 'USD');
  const [first] = local.length ? local : valid;
  if (!first) return null;
  const same = valid.filter((p) => p.currency === first.currency && p.period === first.period);
  return normalizePay({ ...first, min: Math.min(...same.map((p) => p.min)), max: Math.max(...same.map((p) => p.max)) });
}

/** "1 YEAR", "HOUR", "per-hour-wage", "Hourly" -> "hour" */
export function payPeriod(raw) {
  const s = String(raw || '').toLowerCase();
  return ['hour', 'week', 'month', 'year', 'day'].find((p) => s.includes(p)) || (/annual|annum/.test(s) ? 'year' : /daily/.test(s) ? 'day' : null);
}
