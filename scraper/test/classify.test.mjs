import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectTerms, isClearlySoftware, isInternship, isSoftwareRole, specialization } from '../lib/classify.mjs';
import { classifyLocation, classifyLocations } from '../lib/location.mjs';
import { canonicalIdFromUrl, cleanUrl, normalizeTitle } from '../lib/ids.mjs';
import { htmlToText } from '../lib/text.mjs';

test('internship detection', () => {
  for (const t of ['Software Engineer Intern', 'Software Developer Co-op (Winter 2027)', 'SWE Internship', 'Student Developer, 8-month work term']) {
    assert.ok(isInternship(t), t);
  }
  for (const t of ['Senior Software Engineer', 'Internal Tools Engineer', 'International Payments Engineer', 'Engineering Manager, Intern Program']) {
    assert.ok(!isInternship(t), t);
  }
});

test('Canadian student and bank software titles pass both scraper filters', () => {
  for (const title of [
    'Software Developer Co Op', 'Software Engineering Co‑op', 'SDET Co–Op',
    'Test Automation Developer, PEY', 'QA Automation PEY Co-op',
    '2027 Technology Summer Analyst', 'Application Development Summer 2027 Analyst',
    'Stagiaire en développement logiciel', 'Software Engineering Students',
  ]) {
    assert.ok(isInternship(title), title);
    assert.ok(isSoftwareRole(title), title);
  }
  for (const title of ['Senior Software Engineer Co Op', 'Finance Summer Analyst', 'Software Developer (4 months)', 'Technology Analyst']) {
    assert.equal(isInternship(title), false, title);
  }
  for (const title of ['Technology Risk Management, Business Summer Analyst', 'Software Sales Intern', 'AI Product Management Intern', 'Cloud Sales Engineer Co-op', 'Web Design Intern']) {
    assert.equal(isSoftwareRole(title), false, title);
  }
});

test('software role detection', () => {
  assert.ok(isSoftwareRole('Software Engineer Intern'));
  assert.ok(isSoftwareRole('Machine Learning Intern'));
  assert.ok(isSoftwareRole('Embedded Software Intern'));
  assert.ok(isSoftwareRole('Engineering Intern'));
  assert.ok(!isSoftwareRole('Mechanical Engineering Intern'));
  assert.ok(!isSoftwareRole('Marketing Intern'));
  assert.ok(!isSoftwareRole('Non-Tech Intern'));
  assert.ok(!isSoftwareRole('Global Investment Banking, Summer 2028 Analyst (Calgary - Energy & Infrastructure)'));
  assert.ok(isSoftwareRole('Infrastructure Engineering Intern'));
  assert.ok(!isSoftwareRole('Product Design Intern'));
  assert.ok(!isSoftwareRole('Hardware Intern', 'Hardware'));
  assert.ok(isSoftwareRole('Intern, Platform', 'Software'));
});

test('specialization', () => {
  assert.equal(specialization('Machine Learning Engineer Intern'), 'ML / AI');
  assert.equal(specialization('iOS Engineering Intern'), 'Mobile');
  assert.equal(specialization('Backend Developer Intern'), 'Backend');
  assert.equal(specialization('Software Engineer Intern'), 'Software');
});

test('term detection', () => {
  assert.deepEqual(detectTerms('Software Engineer Intern - Summer 2027'), ['Summer 2027']);
  assert.deepEqual(detectTerms("SWE Co-op (Fall '26)"), ['Fall 2026']);
  assert.deepEqual(detectTerms('Software Intern', 'This internship starts in May 2027 and runs 12 weeks.'), ['Summer 2027']);
  assert.deepEqual(detectTerms('Software Intern', 'Graduation date: Winter 2027 or later.'), []);
  assert.deepEqual(detectTerms('Software Engineer, Intern (Summer)', '', Date.UTC(2026, 11, 10)), ['Summer 2027']);
  assert.deepEqual(detectTerms('2028 Global Markets Technical Summer Analyst Internship', '', Date.UTC(2026, 11, 10)), ['Summer 2028']);
  assert.deepEqual(detectTerms('Software Engineer Intern (2027)'), ['2027']);
});

test('location regions', () => {
  const cases = {
    'Toronto, ON, Canada': 'gta',
    'Toronto': 'gta',
    'Toronto, CA': 'gta',
    'Mississauga, Ontario': 'gta',
    'Aurora,Ontario': 'gta',
    'CA_ON_North_York': 'gta',
    'East York, ON': 'gta',
    'Halton Hills, Ontario': 'gta',
    'Bowmanville, ON': 'gta',
    'York Region, Canada': 'gta',
    'Vancouver, WA / Toronto, ON': 'gta',
    'Burlington, MA / Toronto, ON': 'gta',
    'Hamilton, ON': 'ontario',
    'Hamilton, OH': 'us',
    'Burlington, MA': 'us',
    'Burlington, Vermont': 'us',
    'Milton Keynes, UK': 'intl',
    'Concord, CA': 'us',
    'Woodbridge, New Jersey': 'us',
    'Scarborough, UK': 'intl',
    'Aurora, CO': 'us',
    'Waterloo, ON': 'ontario',
    'Ottawa, Ontario, Canada': 'ontario',
    'Waterloo, IA': 'us',
    'Vancouver, BC': 'canada',
    'Vancouver, WA': 'us',
    'Remote in Canada': 'remote_ca',
    'San Francisco, CA': 'us',
    'Remote - US': 'remote_us',
    'New York, NY': 'us',
    'London, UK': 'intl',
    'London, ON': 'ontario',
    'Bucharest': 'intl',
    'Toronto, Ontario, CAN': 'gta',
    'Seattle, Washington, USA': 'us',
    'Remote': 'remote',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(classifyLocation(input), expected, input);
  assert.deepEqual(classifyLocations(['Toronto, ON', 'New York, NY']).sort(), ['gta', 'us']);
});

test('canonical ids collapse aggregator and ATS links', () => {
  assert.equal(canonicalIdFromUrl('https://job-boards.greenhouse.io/stripe/jobs/7031234?utm_source=Simplify'), 'gh:7031234');
  assert.equal(canonicalIdFromUrl('https://stripe.com/jobs/search?gh_jid=7031234'), 'gh:7031234');
  assert.equal(canonicalIdFromUrl('https://jobs.lever.co/palantir/774cf5c9-bf6a-4d77-bf60-d50ef1beb1a0/apply'), 'lever:774cf5c9-bf6a-4d77-bf60-d50ef1beb1a0');
  assert.equal(canonicalIdFromUrl('https://jobs.ashbyhq.com/openai/26a0ae52-97a6-4a46-9216-3c382570d89b'), 'ashby:26a0ae52-97a6-4a46-9216-3c382570d89b');
  assert.equal(
    canonicalIdFromUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Intern_JR1990'),
    canonicalIdFromUrl('https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Intern_JR1990'),
  );
  assert.equal(cleanUrl('https://x.com/job?id=1&utm_source=Simplify&ref=Simplify'), 'https://x.com/job?id=1');
  assert.equal(normalizeTitle('Software Engineer Internship (Summer 2027)'), normalizeTitle('Software Engineer Intern - Summer 2027'));
});

test('html to text', () => {
  assert.equal(htmlToText('&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;One&lt;/li&gt;&lt;/ul&gt;'), 'Hello & welcome\n\n• One');
});

test('a closing country overrides city names shared with Ontario', () => {
  for (const place of ['Peterborough, Cambridgeshire, United Kingdom', 'Hamilton, Bermuda', 'Bratislava, SK', 'United Kingdom, Edinburgh, SC, Freer']) {
    assert.equal(classifyLocation(place), 'intl', place);
  }
  assert.equal(classifyLocation('Peterborough, ON'), 'ontario');
  assert.equal(classifyLocation('Saskatoon, SK'), 'canada');
  assert.equal(classifyLocation('Toronto / London, United Kingdom'), 'gta');
});

test('field engineering and investment roles are not software', () => {
  for (const title of ['Geotechnical Engineering Co-op', 'May 2027 Mining Engineering Co-op', 'Intern, Private Investment Research', 'Student - Transportation Planning & Traffic Engineering']) {
    assert.equal(isSoftwareRole(title), false, title);
  }
  assert.equal(isSoftwareRole('Software Developer Intern, Mining Automation'), true);
  assert.equal(isClearlySoftware('Rail Vehicle Engineering Intern'), false);
  for (const title of ['Platform Engineer Intern', 'Data Engineering Co-op', 'IT Summer Student', 'Software Engineering Intern']) assert.equal(isClearlySoftware(title), true, title);
});