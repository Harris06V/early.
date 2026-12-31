import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPay } from '../lib/pay.mjs';
import { ashbyPay } from '../sources/ashby.mjs';

const pay = (text) => {
  const p = extractPay(text);
  return p && [p.min, p.max, p.period, p.currency];
};

test('pay: reads the formats employers use', () => {
  for (const [text, expected] of [
    ['Pay Details: $23-$30 CAD hourly', [23, 30, 'hour', 'CAD']],
    ['The hourly base salary range for this position is $30-45.', [30, 45, 'hour', null]],
    ['The expected hourly rate for this position is 20 USD \u2013 71 USD.', [20, 71, 'hour', 'USD']],
    ['The hourly rate is $47/hr for Undergrad, $53/hr for Graduate students', [47, 53, 'hour', null]],
    ['Pay Type: Hourly Minimum Pay Range: $18.00 Maximum Pay Range: $25.00', [18, 25, 'hour', null]],
    ['The salary is estimated to be $10,500/month.', [10500, 10500, 'month', null]],
    ['Compensation (based on 2,080 hours per year) ranges from $58,000 to $104,000', [58000, 104000, 'year', null]],
    ['Toronto, ON, CAN - 100,810.00 CAD Annually', [100810, 100810, 'year', 'CAD']],
    ['Student Employee Level 1 $18.00/hr. Exempt', [18, 18, 'hour', null]],
    ['Salaire : 25,50 $ de l\u2019heure', [25.5, 25.5, 'hour', null]],
    ['Salaire de 58 000 $ \u00e0 72 000 $ par ann\u00e9e', [58000, 72000, 'year', null]],
    ['Our interns earn $80-90k per year', [80000, 90000, 'year', null]],
  ]) assert.deepEqual(pay(text), expected, text);
});

test('pay: ignores funding, perks and placeholder amounts', () => {
  for (const text of [
    'We raised a $750M Series D and pay out $2 billion a year',
    'Interns receive a $500-per-week housing/relocation stipend',
    'Base Pay Range: $0.00 - $0.00',
    'We save customers $50,000 annually',
    'We offer a $6,000 Intern Stipend',
  ]) assert.equal(pay(text), null, text);
  assert.deepEqual(pay('Interns make $40/hour plus a $2,000 housing stipend.'), [40, 40, 'hour', null]);
});

test('pay: prefers an hourly figure and converts the others at 40 hours a week', () => {
  assert.equal(extractPay('Annual salary $62,400 per year, paid as an hourly rate of $30 per hour').period, 'hour');
  const yearly = extractPay('The salary is $52,000 - $83,200 per year');
  assert.deepEqual([yearly.hourlyMin, yearly.hourlyMax], [25, 40]);
});

test('ashby: uses the salary component in a North American currency', () => {
  const component = (compensationType, currencyCode, minValue, maxValue) => ({ compensationType, currencyCode, minValue, maxValue, interval: '1 HOUR' });
  const result = ashbyPay({ compensationTiers: [
    { components: [component('Salary', 'GBP', 20, 30)] },
    { components: [component('Salary', 'CAD', 35, 45), component('EquityCashValue', 'CAD', null, null)] },
  ] });
  assert.deepEqual([result.min, result.max, result.currency], [35, 45, 'CAD']);
});
