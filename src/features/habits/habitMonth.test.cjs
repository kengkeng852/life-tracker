const assert = require('node:assert/strict');
const { test } = require('node:test');

const { monthStart, summarizeHabitMonth } = require('./habitMonth.ts');
const { allWeekdays, localDateKey } = require('./checkIns.ts');

function localDate(key) {
  return new Date(key + 'T12:00:00');
}

test('month navigation resets the day before moving across December and February', () => {
  assert.equal(localDateKey(monthStart(localDate('2026-12-31'), 1)), '2027-01-01');
  assert.equal(localDateKey(monthStart(localDate('2027-01-31'), -1)), '2026-12-01');
  const leap = summarizeHabitMonth(new Map(), [], localDate('2028-02-29'), localDate('2028-02-29'));
  const ordinary = summarizeHabitMonth(new Map(), [], localDate('2027-02-28'), localDate('2027-02-28'));
  assert.equal(leap.days.length, 29);
  assert.equal(leap.days[28].key, '2028-02-29');
  assert.equal(ordinary.days.length, 28);
});

test('monthly totals apply dated masks to each habit and preserve recorded history in date detail', () => {
  const habits = [
    { id: 'walk', label: 'Walk', archived: false, schedule: [
      { from: '2026-12-22', weekdayMask: 1 << 2 },
      { from: '2026-12-28', weekdayMask: (1 << 2) | (1 << 3) | (1 << 4) },
    ] },
    { id: 'write', label: 'Write', archived: false, schedule: [{ from: '2026-12-30', weekdayMask: allWeekdays }] },
    { id: 'old', label: 'Old habit', archived: true, schedule: [{ from: '2026-12-01', weekdayMask: allWeekdays }] },
  ];
  const checkIns = new Map([
    ['2026-12-22', new Set(['walk'])],
    ['2026-12-27', new Set(['walk', 'old', 'lifting', 'unknown'])],
    ['2026-12-30', new Set(['write'])],
    ['2026-12-31', new Set(['walk'])],
    ['2027-01-01', new Set(['write'])],
  ]);
  const { days, ...totals } = summarizeHabitMonth(checkIns, habits, localDate('2026-12-01'), localDate('2026-12-30'));
  const statuses = (date) => days[date - 1].entries.map(({ status }) => status);
  assert.deepEqual(totals, { scheduled: 6, due: 4, completed: 2 });
  assert.deepEqual(statuses(21), []);
  assert.deepEqual(statuses(22), ['Done']);
  assert.deepEqual(statuses(27), ['Logged outside schedule', 'Archived check-in']);
  assert.deepEqual(statuses(29), ['Missed']);
  assert.deepEqual(statuses(30), ['Open', 'Done']);
  assert.deepEqual(statuses(31), ['Upcoming', 'Upcoming']);
});
