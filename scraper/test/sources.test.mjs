import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWantedTitle, studentFacets } from '../sources/workday.mjs';
import { cleanLocation, parseJobPage, parseSearchPage } from '../sources/successfactors.mjs';
import { parseCards } from '../sources/linkedin.mjs';

test('workday: finds student facets, skips location facets and "Internal Audit"', () => {
  const facets = [
    { facetParameter: 'jobFamily', values: [{ descriptor: 'Internal Audit', id: 'a' }, { descriptor: 'Campus', id: 'b' }] },
    { facetParameter: 'workerSubType', values: [{ descriptor: 'Student/Coop (Fixed Term)', id: 'c' }, { descriptor: 'Regular', id: 'd' }] },
    { facetParameter: 'locationMainGroup', values: [{ facetParameter: 'locations', values: [{ descriptor: 'Greenville Campus Building A', id: 'e' }] }] },
  ];
  assert.deepEqual(studentFacets(facets).map((f) => f.id), ['b', 'c']);
});

test('workday: student-facet titles without "intern" are accepted only when they name a term', () => {
  assert.equal(isWantedTitle('2027 Summer Capital Markets QTS, Software Developer (Montreal), 4 Months', true), true);
  assert.equal(isWantedTitle('2027 Summer Capital Markets QTS, Software Developer (Montreal), 4 Months', false), false);
  assert.equal(isWantedTitle('Associate, Software Developer Program', true), false);
  assert.equal(isWantedTitle('2027 Summer - Senior Software Developer', true), false);
  assert.equal(isWantedTitle('2027 Wealth Management, Summer Finance Analyst (4-16 months)', true), false);
});

test('successfactors: parses search rows and job pages', () => {
  const html = `<span class="paginationLabel">Results <b>1 – 1</b> of <b>1</b></span>
    <tr class="data-row"><td><span class="jobTitle hidden-phone"><a href="/job/Toronto-Technology-Internship-ON/608957617/" class="jobTitle-link">Canadian Banking - Technology &amp; Analysis Internship/Co-op - Summer 2027</a></span>
    <span class="jobLocation">
      Toronto, ON, CA, M5H 1H1
    </span><span class="jobDate">Dec 14, 2026
    </span></td></tr>`;
  const { total, rows } = parseSearchPage(html, 'https://jobs.scotiabank.com');
  assert.equal(total, 1);
  assert.deepEqual(rows[0], {
    reqId: '608957617',
    url: 'https://jobs.scotiabank.com/job/Toronto-Technology-Internship-ON/608957617/',
    title: 'Canadian Banking - Technology & Analysis Internship/Co-op - Summer 2027',
    location: 'Toronto, ON, Canada',
    date: Date.parse('Dec 14, 2026'),
  });
  assert.equal(cleanLocation('Dallas, TX, US, 75219'), 'Dallas, TX, USA');

  const page = parseJobPage('<meta itemprop="datePosted" content="Mon Dec 14 00:00:00 UTC 2026"><span class="jobdescription"><p>Build <b>things</b>.</p></span><p class="job-location">Toronto</p>');
  assert.equal(page.description, 'Build things.');
  assert.equal(page.postedAt, Date.UTC(2026, 11, 14));
});

test('linkedin: parses guest search cards', () => {
  const html = `<li><div class="base-card" data-entity-urn="urn:li:jobPosting:4466147913">
    <h3 class="base-search-card__title">
      Software Engineer, Intern (Summer 2027) - TOR
    </h3>
    <h4 class="base-search-card__subtitle"><a class="hidden-nested-link" href="#">
      Pratt &amp; Whitney
    </a></h4>
    <span class="job-search-card__location">
      Toronto, Ontario, Canada
    </span>
    <time class="job-search-card__listdate" datetime="2026-12-11">3 days ago</time></div></li>`;
  assert.deepEqual(parseCards(html), [
    { jobId: '4466147913', title: 'Software Engineer, Intern (Summer 2027) - TOR', company: 'Pratt & Whitney', location: 'Toronto, Ontario, Canada', postedAt: Date.parse('2026-12-11T12:00:00Z') },
  ]);
});
