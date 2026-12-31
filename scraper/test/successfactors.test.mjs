import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchSuccessFactors, parseSearchPage, parseJobPage, sitemapJobs } from '../sources/successfactors.mjs';

const origin = 'https://careers.deloitte.ca';
const rss = `<rss version="2.0"><channel><item>
  <title>Software Engineering Intern (Toronto, ON, CA, M5H 0A9)</title>
  <description><![CDATA[&lt;p&gt;Build software.&lt;/p&gt;]]></description>
  <link>${origin}/job/A-&amp;-B/123/</link><g:id>123</g:id>
  <g:expiration_date>2027-01-25</g:expiration_date>
  <g:location>Toronto, ON, CA, M5H 0A9</g:location></item></channel></rss>`;

test('Unify: RSS preserves the job ID, cleans the location and ignores expiration', () => {
  const [job] = sitemapJobs(rss, origin);
  assert.equal(job.reqId, '123');
  assert.equal(job.url, `${origin}/job/A-&-B/123/`);
  assert.equal(job.location, 'Toronto, ON, Canada');
  assert.equal(job.title, 'Software Engineering Intern');
  assert.equal(job.date, undefined);
  assert.deepEqual([...sitemapJobs(rss, 'https://other.example')], []);
});

test('Unify: Posting Start Date follows the page locale', () => {
  const page = (locale, date) => `<html lang="${locale}"><span>Posting Start Date: 
    </span><span lang="${locale}" class="rtltextaligneligible">${date}</span>`;
  assert.equal(parseJobPage(page('en-US', '12/10/26')).postedAt, Date.UTC(2026, 11, 10));
  assert.equal(parseJobPage(page('en-GB', '21/12/2026')).postedAt, Date.UTC(2026, 11, 21));
  assert.equal(parseJobPage(page('en-US', '02/31/26')).postedAt, null);
  assert.equal(parseJobPage('<span>Posting End Date: 12/10/26</span>').postedAt, null);
});

test('tile pages accept reversed link attributes and count thousands', () => {
  const { total, rows } = parseSearchPage(`<span id="tile-search-results-label">Showing 1 to 20 of 1,111 Jobs</span>
    <li class="job-tile job-id-123"><a class="jobTitle-link fontcolor" href="/jobsatcity/job/Toronto/123/">Software Intern</a>
    <div id="job-123-desktop-section-location-value">Toronto, ON, CA</div>
    <div id="job-123-desktop-section-date-value">Dec 10, 2026</div></li>`, origin);
  assert.equal(total, 1111);
  assert.equal(rows[0].location, 'Toronto, ON, Canada');
  assert.equal(rows[0].date, Date.parse('Dec 10, 2026'));
});

test('search advances by actual row count and stops at total', async (t) => {
  const offsets = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const offset = Number(new URL(url).searchParams.get('startrow'));
    offsets.push(offset);
    const ids = offset === 0 ? [1, 2] : [3];
    return new Response(`<span class="paginationLabel">Results of <b>3</b></span>` +
      ids.map(id => `<tr class="data-row"><a href="/job/Software/${id}/" class="jobTitle-link">Software Intern</a></tr>`).join(''));
  });
  const rows = await fetchSuccessFactors({ url: origin, queries: ['intern'] }, {
    known: () => ({ postedAt: 1, primary: 'successfactors' }), hasDescription: () => true,
  });
  assert.deepEqual(offsets, [0, 2]);
  assert.equal(rows.length, 3);
});

test('link-only sitemaps: finds the role from its link and reads the rest from its page', async t => {
  const url = 'https://careers.example.ca';
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async u => {
    if (u.includes('/search/')) return new Response('xweb/rmk-jobs-search');
    if (u.endsWith('sitemap.xml')) return new Response(`<urlset><url><loc>${url}/job/Mississauga-Software-Developer-Intern-ON-L5S-1W1/11/</loc></url>
      <url><loc>${url}/job/Mississauga-Accountant-ON-L5S-1W1/12/</loc></url></urlset>`);
    return new Response('<span itemprop="title">Software Developer, Intern</span><span> 11/17/26 </span><span>02/27/27</span><span itemprop="description"><p>Hourly Rate: $22.70-$30.60</p></span>');
  });
  const [job, ...rest] = await fetchSuccessFactors({ url }, { known: () => undefined, hasDescription: () => false });
  assert.equal(rest.length, 0);
  assert.equal(job.title, 'Software Developer, Intern');
  assert.deepEqual(job.locations, ['Mississauga, ON, Canada']);
  assert.equal(job.postedAt, Date.UTC(2026, 10, 17));
  assert.match(job.description, /22\.70/);
});