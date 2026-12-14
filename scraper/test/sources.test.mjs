import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWantedTitle, studentFacets } from '../sources/workday.mjs';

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
