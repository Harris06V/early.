const INTERN = /\b(interns?|internships?|co[-\u2010-\u2015\s]?ops?|work[- ]term|students?|apprentice(ship)?|placement|pey(?:[- ]?co[- ]?op)?|professional experience year|stagiaires?)\b/i;
// Banks sometimes use "Summer Analyst" as the only internship marker.
const TECH_ANALYST = /\b(?:software (?:engineering|development)|technology|technical|application development)\b/i;
const SUMMER_ANALYST = /\bsummer(?: 20\d{2})? analyst\b/i;
const NOT_INTERN = /\b(senior|sr\.?|staff|principal|manager|director|head of|vp|vice president|new grad(uate)?|full[- ]time employee|postdoc(toral)?)\b/i;
const PHD = /\b(ph\.?\s?d|doctoral|doctorate)\b/i;

const STRONG_SOFTWARE = /\b(software|swe|sde|developer|programmer|back[- ]?end|front[- ]?end|full[- ]?stack|web|mobile|ios|android|machine learning|ml|ai|artificial intelligence|llm|nlp|deep learning|computer vision|data engineer(ing)?|data scien(ce|tist)|data platform|devops|dev ops|site reliability|sre|cloud|infrastructure|platform engineer(ing)?|security engineer(ing)?|application security|cyber ?security|computer science|research engineer|quant(itative)? (developer|dev|research(er)?|engineer)|compiler|kernel|embedded software|firmware|production engineer(ing)?|systems software|distributed systems|developer tools|api|robotics software|autonomy|perception|graphics|game (developer|programmer|engineer))\b/i;
const NON_SOFTWARE = /\b(mechanical|electrical|civil|chemical|structural|geotechnical|geological|mining|metallurg\w*|transportation planning|traffic|power (?:engineer|delivery)|investment|cupe|teaching assistant|manufacturing|process|industrial|hardware|rf|analog|asic|fpga|pcb|propulsion|aerospace|avionics|materials|mechatronics|quality|technician|supply chain|procurement|logistics|marketing|sales|finance|financial|accounting|accountant|audit|tax|legal|counsel|paralegal|hr|human resources|recruit(ing|er)?|talent|people (ops|partner)|designer|ux|ui\/ux|product design|product manag(er|ement)|program manag(er|ement)|project manag(er|ement)|business|operations|strategy|communications|content|editorial|journalism|social media|customer|support|facilities|construction|environmental|health|safety|clinical|nurse|pharma|biology|biolog|chemist|gtm|partnerships|policy|deployment strategist|analyst|investment banking|equity research|private equity|underwriting|actuar(y|ial)|trader|trading assistant|events|brand|creative|video|photograph|writer|copywriter|merchandis|retail|store|warehouse|driver)\b/i;
/** Finance roles whose titles contain software-ish words ("Energy & Infrastructure", "Non-Tech"). */
const NEVER_SOFTWARE = /\b(non-?tech(nical)?|investment banking|equity research|sales (and|&) trading|m&a)(?=\W|$)/i;
const WEAK_SOFTWARE = /\b(engineer|engineering|technology|technical|tech|it|systems?|data|research|computing|digital)\b/i;

export function isInternship(title) {
  return !NOT_INTERN.test(title) && (INTERN.test(title) || (SUMMER_ANALYST.test(title) && TECH_ANALYST.test(title)));
}

export function isSeniorTitle(title) {
  return NOT_INTERN.test(title);
}

export function isPhD(title, degrees = []) {
  if (PHD.test(title)) return true;
  return degrees.length > 0 && degrees.every((d) => /ph\.?d|doctor/i.test(d));
}

/**
 * hint: optional upstream category (Simplify: "Software", "AI/ML/Data", "Quant", "Hardware", "Product").
 */
export function isSoftwareRole(title, hint = '') {
  if (/\b(human capital|infrastructure (?:&|and) project finance)\b/i.test(title)) return false;
  if (NEVER_SOFTWARE.test(title)) return false;
  if (/\b(business development|product management|technical writer|software sales|sales engineer(?:ing)?|web design|ux design|ai marketing)\b/i.test(title)) return false;
  if (STRONG_SOFTWARE.test(title)) return true;
  if (/\b(sdet|test automation|automated testing|qa automation|application development|d[eé]veloppement logiciel)\b/i.test(title)) return true;
  if (SUMMER_ANALYST.test(title) && TECH_ANALYST.test(title) && !NON_SOFTWARE.test(title.replace(SUMMER_ANALYST, ''))) return true;
  if (NON_SOFTWARE.test(title)) return false;
  if (/^(software|ai\/ml\/data|software engineering|data science, ai & machine learning)$/i.test(hint)) return true;
  if (/^(hardware|product|product management)$/i.test(hint)) return false;
  return WEAK_SOFTWARE.test(title);
}

/** Stricter check for employers in every industry, where "Engineering Intern" usually means civil or rail. */
export function isClearlySoftware(title) {
  return isSoftwareRole(title) && (STRONG_SOFTWARE.test(title) || isSoftwareRole(title.replace(/\bengineer(ing)?\b/gi, '')));
}

const SPECIALIZATIONS = [
  ['ML / AI', /\b(machine learning|ml|ai|artificial intelligence|deep learning|llm|nlp|computer vision|perception|applied scien|research scien|generative)\b/i],
  ['Quant', /\b(quant|quantitative|trading|trader|algorithmic)\b/i],
  ['Data', /\b(data (engineer|science|scientist|platform|infrastructure|analytics)|analytics engineer|data)\b/i],
  ['Security', /\b(security|cyber|appsec|offensive|threat)\b/i],
  ['Infrastructure', /\b(infrastructure|infra|devops|dev ops|sre|site reliability|cloud|platform|distributed systems|production engineer|networking|storage|reliability)\b/i],
  ['Mobile', /\b(mobile|ios|android)\b/i],
  ['Embedded & Systems', /\b(embedded|firmware|kernel|gpu|compiler|systems software|robotics|autonomy|hardware|silicon|asic|fpga|operating system)\b/i],
  ['Full stack', /\b(full[- ]?stack)\b/i],
  ['Frontend', /\b(front[- ]?end|ui engineer|web)\b/i],
  ['Backend', /\b(back[- ]?end|server|api)\b/i],
  ['Research', /\b(research)\b/i],
];

export function specialization(title) {
  for (const [label, re] of SPECIALIZATIONS) if (re.test(title)) return label;
  return 'Software';
}

const SEASON_RE = /\b(summer|fall|autumn|winter|spring)\s*(?:term\s*)?(?:of\s*)?['’]?\s*((?:20)?\d{2})\b/gi;
const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/gi;
const MONTH_TO_SEASON = { jan: 'Winter', feb: 'Winter', mar: 'Winter', apr: 'Winter', may: 'Summer', jun: 'Summer', jul: 'Summer', aug: 'Summer', sep: 'Fall', oct: 'Fall', nov: 'Fall', dec: 'Fall' };

function normalizeYear(y) {
  const n = Number(y.length === 2 ? `20${y}` : y);
  return n >= 2025 && n <= 2030 ? n : null;
}

const SEASON_START_MONTH = { Winter: 0, Spring: 3, Summer: 4, Fall: 8 };

function seasonsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(SEASON_RE)) {
    const year = normalizeYear(m[2]);
    if (!year) continue;
    // "Graduation: Winter 2027" describes the candidate, not the internship term.
    if (/graduat|degree|complet|enrol/i.test(text.slice(Math.max(0, m.index - 50), m.index))) continue;
    const season = m[1].toLowerCase() === 'autumn' ? 'Fall' : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    out.add(`${season} ${year}`);
  }
  return out;
}

/** Extracts internship terms like "Summer 2027". Title wins; description start dates are a fallback. */
export function detectTerms(title, description = '', now = Date.now()) {
  let terms = seasonsIn(title);
  const bareSeason = !terms.size && title.match(/\b(summer|fall|autumn|winter|spring)\b(?!\s*['’]?\d)/i);
  if (!terms.size) {
    const head = description.slice(0, 4000);
    terms = seasonsIn(head);
    if (!terms.size) {
      for (const m of head.matchAll(MONTH_RE)) {
        const ctx = head.slice(Math.max(0, m.index - 60), m.index).toLowerCase();
        if (!/(start|begin|commenc|from|term|internship|co-?op|between)/.test(ctx)) continue;
        const year = normalizeYear(m[2]);
        if (year) terms.add(`${MONTH_TO_SEASON[m[1].slice(0, 3).toLowerCase()]} ${year}`);
      }
    }
  }
  if (!terms.size && bareSeason) {
    // "2028 Summer Analyst" names its year elsewhere; plain "Intern (Summer)" means the next such season that hasn't started yet.
    const season = bareSeason[1].toLowerCase() === 'autumn' ? 'Fall' : bareSeason[1][0].toUpperCase() + bareSeason[1].slice(1).toLowerCase();
    const date = new Date(now);
    const titleYear = title.match(/\b(202[5-9]|2030)\b/)?.[1];
    const year = titleYear ? Number(titleYear) : date.getUTCFullYear() + (date.getUTCMonth() >= SEASON_START_MONTH[season] ? 1 : 0);
    terms.add(`${season} ${year}`);
  }
  if (!terms.size) {
    const year = title.match(/\b(202[5-9])\b/);
    if (year) terms.add(year[1]);
  }
  return sortTerms([...terms]);
}

export function detectDuration(text) {
  const m = String(text).match(/\b(4|8|12|16)[- ]?(?:month|mo)s?\b/i);
  return m ? `${m[1]} months` : null;
}

const SEASON_ORDER = { Winter: 0, Spring: 1, Summer: 2, Fall: 3 };
export function sortTerms(terms) {
  return [...new Set(terms)]
    .filter((t) => t && t !== 'N/A')
    .sort((a, b) => {
      const [sa, ya] = a.includes(' ') ? a.split(' ') : ['', a];
      const [sb, yb] = b.includes(' ') ? b.split(' ') : ['', b];
      return Number(ya) - Number(yb) || (SEASON_ORDER[sa] ?? -1) - (SEASON_ORDER[sb] ?? -1);
    });
}
