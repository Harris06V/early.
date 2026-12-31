const GTA = [
  'toronto', 'north york', 'scarborough', 'etobicoke', 'mississauga', 'brampton', 'markham', 'vaughan',
  'richmond hill', 'oakville', 'burlington', 'pickering', 'ajax', 'whitby', 'oshawa', 'thornhill', 'concord',
  'woodbridge', 'milton(?! keynes)', 'newmarket', 'caledon', 'king city', 'stouffville', 'gta',
  'east york', 'halton hills', 'east gwillimbury', 'georgina', 'clarington', 'scugog', 'whitchurch-stouffville',
  'york region', 'peel region', 'durham region', 'halton region', 'greater toronto area',
];
const GTA_CITY = new RegExp(`\\b(?:${GTA.join('|')})\\b`, 'g');
// Require local context for names widely shared with other cities.
const GTA_WITH_PROVINCE = /\b(?:aurora|georgetown|bowmanville|uxbridge|brock|king|york|maple|bolton|port perry|acton|keswick)[,\s-]+(?:on|ontario|canada)\b/;
const ONTARIO = [
  'waterloo', 'kitchener', 'cambridge, on', 'guelph', 'hamilton', 'ottawa', 'kanata', 'nepean', 'london, on',
  'london, ontario', 'kingston', 'windsor, on', 'barrie', 'sudbury', 'peterborough', 'st. catharines', 'niagara',
  'belleville', 'ontario',
];
const CANADA_CITIES = [
  'vancouver', 'burnaby', 'surrey', 'richmond, bc', 'victoria, bc', 'kelowna', 'montreal', 'montréal', 'laval',
  'quebec city', 'québec', 'calgary', 'edmonton', 'winnipeg', 'halifax', 'saskatoon', 'regina', 'fredericton',
  "st. john's", 'moncton', 'british columbia', 'alberta', 'quebec', 'manitoba', 'nova scotia', 'saskatchewan',
];
const CA_PROVINCE = /,\s*(on|bc|ab|qc|mb|sk|ns|nb|nl|pe|pei|yt|nt|nu)\b/;
const US_STATES = new Set(
  'al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc'.split(' '),
);
const US_STATE_NAMES = /\b(california|new york|washington|texas|massachusetts|illinois|colorado|georgia|virginia|pennsylvania|new jersey|oregon|florida|north carolina|michigan|minnesota|arizona|utah|ohio|maryland|tennessee|wisconsin|connecticut|missouri|indiana|nevada|vermont|maine|new hampshire|kentucky|iowa)\b/;
const US_CITIES = /\b(san francisco|new york|nyc|seattle|bellevue|redmond|mountain view|palo alto|menlo park|sunnyvale|san jose|santa clara|cupertino|los angeles|austin|boston|cambridge, ma|chicago|denver|atlanta|miami|bay area|silicon valley)\b/;
const INTERNATIONAL = new RegExp(
  `\\b(${[
    'uk', 'united kingdom', 'england', 'scotland', 'london(?!, on)', 'edinburgh', 'manchester', 'ireland', 'dublin', 'germany', 'berlin', 'munich', 'hamburg', 'frankfurt', 'stuttgart',
    'france', 'paris', 'netherlands', 'amsterdam', 'belgium', 'brussels', 'luxembourg', 'spain', 'barcelona', 'madrid', 'portugal', 'lisbon', 'italy', 'milan', 'rome',
    'switzerland', 'zurich', 'zug', 'geneva', 'lausanne', 'austria', 'vienna', 'poland', 'warsaw', 'krakow', 'kraków', 'wroclaw', 'czech', 'prague', 'hungary', 'budapest',
    'romania', 'bucharest', 'cluj', 'bulgaria', 'sofia', 'serbia', 'belgrade', 'ukraine', 'kyiv', 'estonia', 'tallinn', 'latvia', 'riga', 'lithuania', 'vilnius',
    'sweden', 'stockholm', 'denmark', 'copenhagen', 'norway', 'oslo', 'finland', 'helsinki', 'greece', 'athens', 'turkey', 'istanbul', 'israel', 'tel aviv', 'haifa',
    'uae', 'dubai', 'abu dhabi', 'saudi', 'riyadh', 'egypt', 'cairo', 'nigeria', 'lagos', 'kenya', 'nairobi', 'south africa', 'johannesburg', 'cape town',
    'india', 'bangalore', 'bengaluru', 'hyderabad', 'pune', 'chennai', 'noida', 'gurgaon', 'gurugram', 'delhi', 'mumbai', 'kolkata', 'singapore', 'malaysia', 'kuala lumpur', 'penang',
    'indonesia', 'jakarta', 'thailand', 'bangkok', 'philippines', 'manila', 'makati', 'taguig', 'cebu', 'vietnam', 'hanoi', 'ho chi minh', 'japan', 'tokyo', 'osaka', 'china', 'beijing', 'shanghai', 'shenzhen',
    'hangzhou', 'hong kong', 'taiwan', 'taipei', 'hsinchu', 'korea', 'seoul', 'australia', 'sydney', 'melbourne', 'new zealand', 'auckland', 'brazil', 'são paulo', 'sao paulo',
    'argentina', 'buenos aires', 'colombia', 'bogota', 'bogotá', 'chile', 'santiago', 'peru', 'lima', 'uruguay', 'montevideo', 'mexico', 'guadalajara', 'costa rica', 'emea', 'apac', 'latam', 'europe',
    'armenia', 'yerevan', 'azerbaijan', 'baku', 'kazakhstan', 'almaty', 'uzbekistan', 'tashkent', 'russia', 'moscow', 'belarus', 'minsk', 'moldova', 'pakistan', 'karachi', 'lahore', 'islamabad',
    'bangladesh', 'dhaka', 'sri lanka', 'colombo', 'nepal', 'kathmandu', 'morocco', 'casablanca', 'tunisia', 'ghana', 'accra', 'rwanda', 'kigali', 'ethiopia', 'qatar', 'doha', 'bahrain', 'kuwait',
    'jordan', 'amman', 'lebanon', 'beirut', 'cyprus', 'malta', 'iceland', 'slovakia', 'bratislava', 'slovenia', 'ljubljana', 'croatia', 'zagreb', 'albania', 'tirana',
  ].join('|')})\\b`,
);

/** A closing country settles names Ontario shares with other places (Peterborough, Hamilton, Kingston). */
const FOREIGN_COUNTRY = /,\s*(?:uk|united kingdom|england|scotland|wales|ireland|germany|france|netherlands|spain|italy|switzerland|poland|romania|slovakia|india|china|japan|singapore|australia|new zealand|south africa|brazil|bermuda|jamaica)\s*$|^\s*(?:united kingdom|costa rica|india|china)\s*,/;

export const REGION_LABELS = {
  gta: 'GTA',
  ontario: 'Ontario',
  remote_ca: 'Remote (Canada)',
  canada: 'Canada',
  us: 'United States',
  remote_us: 'Remote (US)',
  remote: 'Remote',
  intl: 'International',
  unknown: 'Unknown',
};

/** Maps a free-form location string to a coarse region used for relevance and filtering. */
export function classifyLocation(raw) {
  const s = ` ${String(raw || '').toLowerCase().replace(/[_\s]+/g, ' ').trim()} `;
  if (!s.trim()) return 'unknown';
  const remote = /\b(remote|anywhere|virtual|work from home|distributed)\b/.test(s);

  if (FOREIGN_COUNTRY.test(s) && !/\b(?:canada|ontario|usa|united states)\b/.test(s) && !CA_PROVINCE.test(s) && !/\btoronto\b/.test(s)) return 'intl';
  // "Bratislava, SK" is Slovakia, not Saskatchewan.
  if (/\b(?:bratislava|kosice|zilina)\b/.test(s)) return 'intl';

  const stateCodes = [...s.matchAll(/,\s*([a-z]{2})\b/g)].map((m) => m[1]);
  const hasCanadaWord = /\b(canada|can)\b/.test(s);
  // ", CA" means California unless Canada is spelled out.
  const caProvince = CA_PROVINCE.test(s);
  const usState = stateCodes.some((code) => US_STATES.has(code) && !(code === 'ca' && hasCanadaWord));
  const usAmbiguousCity = /waterloo,\s*ia|hamilton,\s*(oh|nj|mt)|london,\s*(ky|oh)|kingston,\s*ny|vancouver,\s*wa|ontario,\s*ca\b/.test(s);
  // Check each city separately: "Burlington, MA / Toronto, ON" still includes Toronto.
  const isGta = GTA_WITH_PROVINCE.test(s) || [...s.matchAll(GTA_CITY)].some((match) => {
    const tail = s.slice(match.index + match[0].length);
    const suffix = tail.replace(/^[,\s-]+/, '');
    const code = tail.match(/^\s*,\s*([a-z]{2})\b/)?.[1];
    if (/^(?:on|ontario|canada)\b/.test(suffix)) return true;
    // "Toronto, CA" uses a country code; "Concord, CA" usually means California.
    if (code === 'ca' && (hasCanadaWord || match[0] === 'toronto')) return true;
    if (US_STATES.has(code)) return false;
    return US_STATE_NAMES.exec(suffix)?.index !== 0 && !/^(?:usa|us|united states|uk|united kingdom|england)\b/.test(suffix);
  });
  const isOntario = !usAmbiguousCity && (ONTARIO.some((city) => s.includes(city)) || /,\s*on\b/.test(s));
  const canadaSignal = hasCanadaWord || caProvince || isGta || isOntario || (!usAmbiguousCity && CANADA_CITIES.some((city) => s.includes(city)));
  const usSignal = /\b(united states|usa|u\.s\.a?\.?|us)\b/.test(s) || usState || US_STATE_NAMES.test(s) || US_CITIES.test(s);
  const strongCanada = hasCanadaWord || caProvince || isGta || isOntario;

  if (canadaSignal && (!usSignal || strongCanada)) {
    if (isGta) return 'gta';
    if (isOntario) return 'ontario';
    return remote ? 'remote_ca' : 'canada';
  }
  if (usSignal) return remote ? 'remote_us' : 'us';
  if (INTERNATIONAL.test(s)) return 'intl';
  return remote ? 'remote' : 'unknown';
}

export function classifyLocations(locations) {
  const regions = new Set((locations?.length ? locations : ['']).map(classifyLocation));
  if (regions.size > 1) regions.delete('unknown');
  return [...regions];
}

export const inCanada = (regions) => regions.some((r) => r === 'gta' || r === 'ontario' || r === 'canada' || r === 'remote_ca');

/** A posting is in scope if any location is in Canada or the US (or ambiguous/remote). */
export function inScope(regions) {
  return regions.some((r) => r !== 'intl');
}
