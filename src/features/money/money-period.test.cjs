const assert = require('node:assert/strict');
const { test } = require('node:test');

const { moneyPeriod, summarizeExpenses } = require('./money-period.ts');

test('uses local Monday to Sunday weeks and calendar months across years', () => {
  assert.deepEqual(moneyPeriod('2027-01-03', 'Week'), {
    start: '2026-12-28', end: '2027-01-03', earlier: '2026-12-27', later: '2027-01-04',
  });
  assert.deepEqual(moneyPeriod('2027-01-04', 'Week'), {
    start: '2027-01-04', end: '2027-01-10', earlier: '2027-01-03', later: '2027-01-11',
  });
  assert.deepEqual(moneyPeriod('2028-02-29', 'Month'), {
    start: '2028-02-01', end: '2028-02-29', earlier: '2028-01-31', later: '2028-03-01',
  });
});

test('keeps period bounds and navigation within supported date keys', () => {
  for (const period of ['Day', 'Week', 'Month']) {
    const first = moneyPeriod('0001-01-01', period);
    assert.equal(first.start, '0001-01-01');
    assert.equal(first.earlier, null);
    const final = moneyPeriod('9999-12-31', period);
    assert.equal(final.end, '9999-12-31');
    assert.equal(final.later, null);
  }
});

test('totals whole satang and uses a stable category tie order', () => {
  const entries = [
    { category: 'Travel', satang: 8705 },
    { category: 'Food', satang: 6000 },
    { category: 'Food', satang: 2705 },
  ];
  assert.deepEqual(summarizeExpenses(entries), { spent: 17410, largest: ['Food', 8705] });
  assert.deepEqual(summarizeExpenses([...entries].reverse()), { spent: 17410, largest: ['Food', 8705] });
  assert.deepEqual(summarizeExpenses([]), { spent: 0, largest: undefined });
});
