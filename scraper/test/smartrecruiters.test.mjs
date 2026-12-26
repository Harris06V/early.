import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalIdFromUrl } from '../lib/ids.mjs';
import { fetchSmartRecruiters } from '../sources/smartrecruiters.mjs';

const source = { slug: 'Ubisoft2' };
const base = 'https://api.smartrecruiters.com/v1/companies/Ubisoft2/postings';
const row = {
  id: '744000163482809',
  name: 'Software Developer',
  experienceLevel: { id: 'internship' },
  location: { fullLocation: 'Toronto, ON, Canada' },
  releasedDate: '2026-11-24T15:11:56.788Z',
};

function serve(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    const next = responses.shift();
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}

test('SmartRecruiters paginates by returned count, deduplicates and enriches only software internships', async (t) => {
  const other = { ...row, id: '744000163482810', name: 'Marketing Intern' };
  const calls = serve(t,
    { offset: 0, totalFound: 3, content: [row, other] },
    { offset: 2, totalFound: 3, content: [row] },
    { jobAd: { sections: {
      jobDescription: { text: '<p>Build <b>tools</b>.</p>' },
      qualifications: { text: 'C++ &amp; Python' },
      additionalInformation: { text: 'Summer 2027' },
    } } },
  );
  const jobs = await fetchSmartRecruiters(source);
  assert.deepEqual(calls, [`${base}?country=ca&limit=100&offset=0`, `${base}?country=ca&limit=100&offset=2`, `${base}/${row.id}`]);
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs[0], {
    id: `sr:${row.id}`, title: row.name, url: `https://jobs.smartrecruiters.com/Ubisoft2/${row.id}`,
    internHint: true, locations: ['Toronto, ON, Canada'], postedAt: Date.parse(row.releasedDate), postedPrecise: true,
    description: 'Build tools.\n\nC++ & Python\n\nSummer 2027',
  });
  assert.equal(canonicalIdFromUrl(jobs[0].url), jobs[0].id);
});

test('SmartRecruiters handles employment hints, cached descriptions and remote Canadian locations', async (t) => {
  const posting = { ...row, experienceLevel: {}, typeOfEmployment: { id: 'intern' },
    location: { city: 'Vaughan', region: 'ON', country: 'ca', remote: true }, releasedDate: null };
  const calls = serve(t, { offset: 0, totalFound: 1, content: [posting] });
  const [job] = await fetchSmartRecruiters(source, { hasDescription: (id) => id === `sr:${row.id}` });
  assert.equal(calls.length, 1);
  assert.equal(job.internHint, true);
  assert.equal(job.postedAt, null);
  assert.deepEqual(job.locations, ['Vaughan, ON, Canada', 'Remote Canada']);
});

test('SmartRecruiters retains listings if a detail disappears', async (t) => {
  const posting = { ...row, name: 'Game Programmer Co-op', experienceLevel: {} };
  const calls = serve(t, { offset: 0, totalFound: 1, content: [posting] }, new Response(null, { status: 404 }));
  const [job] = await fetchSmartRecruiters(source);
  assert.equal(calls.length, 2);
  assert.equal(job.title, posting.name);
  assert.equal(job.description, undefined);
});

test('SmartRecruiters distinguishes an empty board from incomplete or malformed results', async (t) => {
  serve(t, { offset: 0, totalFound: 0, content: [] }, { offset: 0, totalFound: 2, content: [row] },
    { offset: 1, totalFound: 2, content: [] }, {});
  assert.deepEqual(await fetchSmartRecruiters(source), []);
  await assert.rejects(fetchSmartRecruiters(source), /Incomplete SmartRecruiters/);
  await assert.rejects(fetchSmartRecruiters(source), /Invalid SmartRecruiters/);
});
