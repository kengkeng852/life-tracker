const assert = require('node:assert/strict');
const { test } = require('node:test');

const { moneyPeriod, summarizeMoney } = require('./money-period.ts');
const { formatBaht } = require('./transaction.ts');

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
    { category: 'Travel', satang: 8705, kind: 'expense' },
    { category: 'Food', satang: 6000, kind: 'expense' },
    { category: 'Food', satang: 2705, kind: 'expense' },
  ];
  const expected = { spent: 17410, income: 0, net: -17410, spendingByCategory: [['Food', 8705], ['Travel', 8705]] };
  assert.deepEqual(summarizeMoney(entries), expected);
  assert.deepEqual(summarizeMoney([...entries].reverse()), expected);
  assert.deepEqual(summarizeMoney([]), { spent: 0, income: 0, net: 0, spendingByCategory: [] });
  assert.equal(formatBaht(-8705), `−฿${(87.05).toLocaleString()}`);
});

test('counts income toward net without adding it to any spending category', () => {
  const income = { category: 'Travel', satang: 10000, kind: 'income' };
  const entries = [income, { category: 'Travel', satang: 1000, kind: 'expense' }, { category: 'Food', satang: 2000, kind: 'expense' }];
  assert.deepEqual(summarizeMoney([income]), { spent: 0, income: 10000, net: 10000, spendingByCategory: [] });
  assert.deepEqual(summarizeMoney(entries), { spent: 3000, income: 10000, net: 7000, spendingByCategory: [['Food', 2000], ['Travel', 1000]] });
});
