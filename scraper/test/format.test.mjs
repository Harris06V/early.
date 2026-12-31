import test from 'node:test';
import assert from 'node:assert/strict';
import { payLabel, postedLabel } from '../../web/js/format.js';

test('listing: date-only postings keep the employer\'s day in Toronto', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Toronto';
  try {
    const postedAt = Date.UTC(2026, 11, 14);
    assert.match(postedLabel({ postedAt }).text, /^Posted .*14/);
    assert.match(postedLabel({ postedAt, postedFrom: 'feed' }).text, /^Listed .*14/);
    assert.match(postedLabel({ postedAt: Date.UTC(2026, 11, 14, 3), postedPrecise: true }).text, /13/);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('listing: pay is shown hourly and marked when converted', () => {
  const hourly = payLabel({ regions: ['gta'], pay: { min: 28.5, max: 34, period: 'hour', currency: null, hourlyMin: 28.5, hourlyMax: 34 } });
  assert.deepEqual([hourly.value, hourly.currency], ['$28.50\u2013$34', 'CAD']);
  const yearly = payLabel({ regions: ['us', 'gta'], pay: { min: 62400, max: 62400, period: 'year', currency: null, hourlyMin: 30, hourlyMax: 30 } });
  assert.deepEqual([yearly.value, yearly.currency, yearly.original], ['\u2248 $30', '', '$62,400/year']);
  assert.equal(payLabel({}), null);
});
