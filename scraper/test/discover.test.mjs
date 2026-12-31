import test from 'node:test';
import assert from 'node:assert/strict';
import { boardFromUrl, learnBoards, learnedSources } from '../lib/discover.mjs';

const companies = { resolve: (name) => ({ name, tier: null }) };
const DAY = 86400000;
const now = Date.UTC(2026, 11, 31);
const learn = (boards, listings, configured = []) => learnBoards(boards, listings, { companies, configured, now });

test('discovery: recognises boards from job links', () => {
  assert.deepEqual(boardFromUrl('https://job-boards.greenhouse.io/acme/jobs/123'), { ats: 'greenhouse', slug: 'acme' });
  assert.deepEqual(boardFromUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=1'), { ats: 'greenhouse', slug: 'acme' });
  assert.deepEqual(boardFromUrl('https://ats.rippling.com/en-CA/acme/jobs/1'), { ats: 'rippling', slug: 'acme' });
  assert.deepEqual(boardFromUrl('https://hdks.fa.ca2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/9'),
    { ats: 'oracle', url: 'https://hdks.fa.ca2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1' });
  for (const url of ['https://acme.com/jobs/1', 'https://jobs.lever.co/', 'https://jobs.ashbyhq.com/%E0%A4%A', 'nope']) assert.equal(boardFromUrl(url), null, url);
});

test('discovery: keeps Canadian employers only, Ontario first, without duplicating configured boards', () => {
  const at = (slug, locations, postedAt = now) => ({ url: `https://jobs.lever.co/${slug}/x`, company: slug, locations, postedAt });
  const boards = learn({}, [
    at('vancouver', ['Vancouver, BC']), at('toronto', ['Toronto, ON']), at('austin', ['Austin, TX']),
    at('Waabi', ['Toronto, ON']), at('ancient', ['Toronto, ON'], now - 500 * DAY),
  ], ['lever:waabi']);
  const sources = learnedSources(boards);
  assert.deepEqual(sources.map((s) => s.slug), ['toronto', 'vancouver']);
  assert.ok(sources.every((s) => s.auto && s.canadaOnly));
});

test('discovery: a deleted board stays away for a month', () => {
  const listing = { url: 'https://jobs.lever.co/acme/x', company: 'Acme', locations: ['Toronto, ON'], postedAt: now };
  const boards = learn({}, [listing]);
  boards['lever:acme'].goneAt = now - DAY;
  assert.equal(learnedSources(learn(boards, [listing])).length, 0);
  boards['lever:acme'].goneAt = now - 31 * DAY;
  assert.equal(learnedSources(learn(boards, [listing])).length, 1);
});
