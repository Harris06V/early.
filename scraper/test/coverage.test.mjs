import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchEightfold } from '../sources/eightfold.mjs';
import { fetchApple, fetchGoogle } from '../sources/canada.mjs';
import { fetchRecruitee } from '../sources/recruitee.mjs';
import { fetchSuccessFactors } from '../sources/successfactors.mjs';
import { notify } from '../lib/notify.mjs';
import { buildSourceList } from '../sources/index.mjs';
import { loadCompanies } from '../lib/companies.mjs';

test('direct GTA boards have unique IDs and no long polling overrides', () => {
  const registry = loadCompanies(new URL('../../config/companies.json', import.meta.url));
  const sources = buildSourceList(registry.sources);
  assert.equal(sources.filter(s => s.company).length, registry.sources.length);
  for (const source of sources) {
    assert.ok((source.everyMinutes ?? source.adapter.everyMinutes) <= 25, source.id);
    if (source.company) assert.equal(registry.resolve(source.company).name, source.company);
  }
  for (const company of ['Deloitte', 'Microsoft', 'Qualcomm', 'RBC', 'EQ Bank', 'Celestica']) {
    assert.ok(sources.some(s => s.company === company), company);
  }
});

test('Eightfold pages by returned count and deduplicates keyword results', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async url => {
    const { searchParams, hostname } = new URL(url);
    assert.equal(hostname, 'apply.careers.microsoft.com');
    assert.equal(searchParams.get('location'), 'Canada');
    const id = Number(searchParams.get('start')) + 1;
    return Response.json({ data: { count: 2, positions: [{ id, name: 'Developer Intern', locations: ['Toronto'] }] } });
  });
  const jobs = await fetchEightfold({ slug: 'microsoft' });
  assert.deepEqual(jobs.map(j => j.id), ['ef:apply.careers.microsoft.com:1', 'ef:apply.careers.microsoft.com:2']);
});

test('Google Canada keeps all offices on computer science student roles', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(`Showing 1 to 1 of 1 rows
    <h3>Student Researcher, BS/MS</h3><span class="r0wTof ">Waterloo, ON</span><span class="r0wTof x">; Toronto, ON</span>
    <h4>Minimum qualifications</h4><ul><li>Computer Science</li></ul><a href="jobs/results/123-research?location=Canada">Learn more</a>`));
  const [j] = await fetchGoogle();
  assert.equal(j.hint, 'Software');
  assert.deepEqual(j.locations, ['Waterloo, ON', 'Toronto, ON']);
  assert.equal(j.id, 'google:123');
});

test('Apple Canada reads the embedded search results and rejects changed markup', async t => {
  const search = { totalRecords: 1, searchResults: [{
    reqId: '123-4', transformedPostingTitle: 'software-intern', postingTitle: 'Software Intern',
    locations: [{ name: 'Toronto', countryName: 'Canada' }], postDateInGMT: '2026-12-10T19:45:00Z',
  }] };
  const data = JSON.stringify(JSON.stringify({ loaderData: { search } }));
  let html = `<script>window.__staticRouterHydrationData = JSON.parse(${data});</script>`;
  t.mock.method(globalThis, 'fetch', async () => new Response(html));
  const [j] = await fetchApple();
  assert.equal(j.url, 'https://jobs.apple.com/en-ca/details/123-4/software-intern');
  assert.deepEqual(j.locations, ['Toronto, Canada']);
  html = '<html></html>';
  await assert.rejects(fetchApple(), /Invalid Apple/);
});

test('Recruitee includes secondary offices and employer publication time', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ offers: [{
    id: 123, title: 'Software Intern', careers_url: 'https://example.recruitee.com/o/test',
    locations: [{ city: 'Ottawa' }, { city: 'Markham', state: 'Ontario' }], published_at: '2026-12-22 19:45:01 UTC',
  }] }));
  const [job] = await fetchRecruitee({ slug: 'example' });
  assert.equal(job.locations[1], 'Markham, Ontario');
  assert.equal(job.postedAt, Date.UTC(2026, 11, 22, 19, 45, 1));
});

test('Deloitte sitemap finds Toronto as a secondary office and fetches the original date', async t => {
  const url = 'https://careers.deloitte.ca';
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  t.mock.method(globalThis, 'fetch', async u => {
    if (u.includes('/search/')) return new Response('xweb/rmk-jobs-search');
    if (u.endsWith('sitemap.xml')) return new Response(`<rss version="2.0"><item><title>Software Intern</title>
      <link>${url}/job/Montreal/123/</link><g:id>123</g:id><g:location>Montreal, QC</g:location>
      <description><![CDATA[All Available Locations: Montreal, QC; Toronto, ON]]></description></item></rss>`);
    return new Response('<span>Posting Start Date:</span><span>12/10/26</span>');
  });
  const [job] = await fetchSuccessFactors({ url }, {
    known: () => ({ primary: 'simplify', postedAt: Date.UTC(2026, 11, 25) }), hasDescription: () => true,
  });
  assert.deepEqual(job.locations, ['Montreal, QC', 'Toronto, ON']);
  assert.equal(job.postedAt, Date.UTC(2026, 11, 10));
});

test('push batches retain every job and put GTA first', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, opt) => {
    sent.push(JSON.parse(opt.body));
    return new Response('');
  });
  const jobs = Array.from({ length: 23 }, (_, i) => ({
    company: 'Acme', title: `Intern ${i}`, locations: [], terms: [], regions: [i === 22 ? 'gta' : 'us'],
  }));
  await notify(jobs, { log: assert.fail, env: { NTFY_TOPIC: 'test', DISCORD_WEBHOOK_URL: 'https://example.com' } });
  const discord = sent.flatMap(m => m.embeds ?? []);
  const ntfy = sent.flatMap(m => m.message?.split('\n') ?? []);
  assert.equal(discord.length, 23);
  assert.equal(ntfy.length, 23);
  assert.equal(discord[0].title, 'Intern 22');
  assert.match(ntfy[0], /^Intern 22 /);
});
