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
