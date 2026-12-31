import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWorkday } from '../sources/workday.mjs';

const student = { title: 'Student, Associate Software Engineer (Winter 2027)', externalPath: '/job/Toronto-ON/Software_R1' };

async function scan(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    if (!options.body) return new Response('');
    const body = JSON.parse(options.body);
    calls.push([body.searchText, body.offset]);
    return Response.json(respond(body));
  });
  const results = await fetchWorkday({ url: 'https://example.wd3.myworkdayjobs.com/Campus' }, {
    known: () => ({}), hasDescription: () => true,
  });
  assert.deepEqual(results.map(p => p.title), [student.title]);
  return calls;
}

test('small unfaceted boards reuse the overview and read remaining pages once', async t => {
  const calls = await scan(t, ({ offset }) => ({
    total: offset ? 0 : 21,
    jobPostings: offset ? [student] : Array(20).fill({ title: 'Accountant' }),
  }));
  assert.deepEqual(calls, [['', 0], ['', 20]]);
});

test('large unfaceted boards search student and deduplicate overview hits', async t => {
  const calls = await scan(t, ({ searchText }) => ({
    total: searchText ? 1 : 100,
    jobPostings: !searchText || searchText === 'student' ? [student] : [],
  }));
  assert.deepEqual(calls, [['', 0], ['intern', 0], ['co-op', 0], ['student', 0]]);
});

const challenge = () => new Response('', { status: 429, headers: { 'cf-mitigated': 'challenge' } });

test('an interrupted board keeps its postings and resumes at the page that failed', async t => {
  const offsets = [];
  let blocked = true;
  t.mock.method(globalThis, 'setTimeout', (fn) => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    if (!options.body) return new Response('');
    const { offset } = JSON.parse(options.body);
    offsets.push(offset);
    if (offset && blocked) return challenge();
    return Response.json({ total: 21, jobPostings: offset ? [{ ...student, externalPath: '/job/Toronto-ON/Software_R2' }] : [student, ...Array(19).fill({ title: 'Accountant' })] });
  });
  const pages = new Map();
  const source = { id: 'workday:resume/Campus', url: 'https://resume.wd3.myworkdayjobs.com/Campus' };
  const ctx = { known: () => ({}), hasDescription: () => true, checkpoint: () => pages };
  await assert.rejects(fetchWorkday(source, ctx), (error) => {
    assert.ok(error.challenged);
    assert.equal(error.partial.length, 1);
    return true;
  });
  blocked = false;
  assert.equal((await fetchWorkday(source, ctx)).length, 2);
  assert.deepEqual(offsets, [0, 20, 20, 20]);
});

test('student categories share one search limited to Canada and the US', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    if (!options.body) return new Response('');
    bodies.push(JSON.parse(options.body));
    return Response.json({ total: 500, jobPostings: [], facets: [
      { facetParameter: 'workerSubType', values: [{ descriptor: 'Intern', id: 'i' }, { descriptor: 'Co-op', id: 'c' }] },
      { facetParameter: 'locationMainGroup', values: [{ facetParameter: 'locationCountry', values: [{ descriptor: 'India', id: 'in' }, { descriptor: 'Canada', id: 'ca' }] }] },
    ] });
  });
  await fetchWorkday({ url: 'https://facets.wd3.myworkdayjobs.com/Jobs' }, { known: () => ({}), hasDescription: () => true });
  assert.deepEqual(bodies[1].appliedFacets, { locationCountry: ['ca'], workerSubType: ['i', 'c'] });
  assert.equal(bodies.length, 4);
});
