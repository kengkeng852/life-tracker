const assert = require('node:assert/strict');
const { test } = require('node:test');
const { baht, moneyReport, reportCategories, reportFilters, reportToday } = require('./money-report.ts');

const entries = [
  { id: 'old', dateKey: '2026-11-30', category: 'Food', satang: 999, kind: 'expense' },
  { id: 'first', dateKey: '2026-12-06', category: 'Food', satang: 10, kind: 'expense' },
  { id: 'second', dateKey: '2026-12-07', category: 'Food', satang: 20, kind: 'expense' },
  { id: 'income', dateKey: '2026-12-07', category: 'Food', satang: 100, kind: 'income' },
  { id: 'travel', dateKey: '2026-12-08', category: 'Travel', satang: 85, kind: 'expense' },
  { id: 'future', dateKey: '2026-12-09', category: 'Food', satang: 999, kind: 'expense' },
];

test('date and category filters apply to the same exact totals, categories, trend and dated entries', () => {
  const filter = reportFilters({ start: '2026-12-06', end: '2026-12-08', category: 'Food' },
    '2026-12-29', reportCategories(entries));
  const report = moneyReport(entries, filter);
  assert.deepEqual(report.visible.map(({ id }) => id), ['income', 'second', 'first']);
  assert.deepEqual([report.income, report.spent, report.net], [100n, 30n, 70n]);
  assert.deepEqual(report.spendingByCategory, [['Food', 30n]]);
  assert.deepEqual(report.weeks, [
    ['2026-11-30', { income: 0n, spent: 10n }],
    ['2026-12-07', { income: 100n, spent: 20n }],
  ]);
  assert.equal(baht(report.net), '฿0.70');
});

test('period defaults use Bangkok dates and invalid custom dates produce readable feedback', () => {
  const today = reportToday(new Date('2026-12-31T18:00:00Z'));
  assert.equal(today, '2027-01-01');
  const filter = reportFilters({ start: '2026-11-31', end: '2026-12-01', category: ['Food', 'Travel'] }, today, []);
  assert.equal(filter.start, '2027-01-01');
  assert.equal(filter.end, '2027-01-31');
  assert.equal(filter.category, '');
  assert.match(filter.message, /valid date range/);
  const empty = moneyReport([], filter);
  assert.equal(baht(empty.net), '฿0.00');
  assert.equal(baht(-1n), '−฿0.01');
  assert.equal(baht(9_007_199_254_740_993n), '฿90,071,992,547,409.93');
});

test('category changes keep an unchanged preset and anchor while edited dates can become custom', () => {
  const today = '2026-12-29';
  const preset = { period: 'Week', anchor: '2026-12-09', category: 'Food' };
  const available = ['Food'];
  const unchanged = reportFilters({ ...preset, start: '2026-12-07', end: '2026-12-13' }, today, available);
  assert.equal(unchanged.period, 'Week');
  assert.equal(unchanged.anchor, preset.anchor);
  assert.equal(unchanged.category, 'Food');

  const custom = reportFilters({ ...preset, start: '2026-12-08', end: '2026-12-13' }, today, available);
  assert.equal(custom.period, 'Custom');
  assert.equal(custom.anchor, '2026-12-13');

  const invalid = reportFilters({ ...preset, start: '2026-12-14', end: '2026-12-13' }, today, available);
  assert.equal(invalid.period, 'Week');
  assert.equal(invalid.anchor, preset.anchor);
  assert.equal(invalid.start, '2026-12-07');
  assert.equal(invalid.end, '2026-12-13');
  assert.match(invalid.message, /valid date range/);
});
