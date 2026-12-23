const { strict: assert } = require('node:assert');
const { test } = require('node:test');

const { localDateKey, toggleCheckIn, weekFor } = require('./checkIns.ts');

test('Sunday belongs to the Monday week that crosses New Year', () => {
  const today = new Date(2027, 0, 3, 0, 1);
  const week = weekFor(today, 0);
  assert.deepEqual(week.map(day => day.key), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
    '2027-01-01', '2027-01-02', '2027-01-03',
  ]);
  assert.deepEqual(week.filter(day => day.isToday), [week[6]]);
  assert.ok(weekFor(today, 1).every(day => day.future && !day.isToday));
});

test('returning from the previous week keeps separate history and today', () => {
  const today = new Date(2026, 11, 30, 23, 59);
  const current = weekFor(today, 0);
  const previous = weekFor(today, -1);
  assert.equal(previous[0].key, '2026-12-21');
  assert.equal(previous[6].key, '2026-12-27');
  assert.ok(previous.every(day => !day.isToday && !day.future));
  const checked = toggleCheckIn(new Map(), current[2].key, 'read');
  const both = toggleCheckIn(checked, previous[2].key, 'read');
  const undone = toggleCheckIn(both, previous[2].key, 'read');
  const back = weekFor(today, 0);
  assert.equal(back[2].isToday, true);
  assert.equal(back[2].future, false);
  assert.equal(back[3].future, true);
  assert.ok(undone.get(back[2].key).has('read'));
  assert.equal(undone.has(previous[2].key), false);
});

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
