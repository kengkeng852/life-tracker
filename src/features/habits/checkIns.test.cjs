const { strict: assert } = require('node:assert');
const { test } = require('node:test');

const { localDateKey, toggleCheckIn } = require('./checkIns.ts');

test('checking and undoing one habit preserves other habits and dates', () => {
  const today = localDateKey(new Date(2026, 11, 31, 23, 59));
  const tomorrow = localDateKey(new Date(2027, 0, 1));
  const empty = new Map();
  const stretchToday = toggleCheckIn(empty, today, 'stretch');
  const twoToday = toggleCheckIn(stretchToday, today, 'read');
  const withTomorrow = toggleCheckIn(twoToday, tomorrow, 'stretch');
  const undone = toggleCheckIn(withTomorrow, today, 'stretch');

  assert.equal(today, '2026-12-31');
  assert.equal(tomorrow, '2027-01-01');
  assert.deepEqual([...undone.get(today)], ['read']);
  assert.deepEqual([...undone.get(tomorrow)], ['stretch']);
  assert.deepEqual([...withTomorrow.get(today)], ['stretch', 'read']);
  assert.equal(empty.size, 0);
});
