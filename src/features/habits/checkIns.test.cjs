const { strict: assert } = require('node:assert');
const { test } = require('node:test');

const { checkInStatus, presetHabits: habits, localDateKey, summarizeHabitWeek, toggleCheckIn, weekFor } = require('./checkIns.ts');
const { untilMidnight } = require('../../dates/local-date.ts');
const [stretch, meditate, read, code] = habits;

test('preset habits follow their schedules from Monday through Sunday', () => {
  const monday = new Date(2027, 0, 4);
  const week = weekFor(monday, 0);
  const empty = new Map();
  const daily = ['Open', 'Open', 'Open', 'Open', 'Open', 'Open', 'Open'];
  const weekdays = ['Open', 'Open', 'Open', 'Open', 'Open', 'Rest', 'Rest'];

  const statuses = Object.fromEntries(habits.map(habit => [
    habit.id,
    week.map(({ date }) => checkInStatus(empty, date, habit, date)),
  ]));

  assert.deepEqual(statuses, {
    stretch: daily,
    meditate: daily,
    read: daily,
    code: weekdays,
  });
});

test('weekend Code is rest, daily habits stay open, and later dates cannot be edited', () => {
  const saturday = new Date(2027, 0, 2);
  const week = weekFor(saturday, 0);
  const empty = new Map();
  assert.equal(code.id, 'code');
  for (const habit of [stretch, meditate, read]) {
    assert.equal(checkInStatus(empty, saturday, habit, saturday), 'Open');
    assert.equal(checkInStatus(empty, week[6].date, habit, saturday), 'Later');
    assert.equal(toggleCheckIn(empty, week[6].date, habit, saturday), empty);
  }
  for (const { date } of week.slice(5)) {
    assert.equal(checkInStatus(empty, date, code, week[6].date), 'Rest');
    assert.equal(toggleCheckIn(empty, date, code, week[6].date), empty);
  }
  const friday = week[4].date;
  assert.equal(checkInStatus(empty, friday, code, saturday), 'Missed');
  const corrected = toggleCheckIn(empty, friday, code, saturday);
  assert.equal(checkInStatus(corrected, friday, code, saturday), 'Done');
});

test('local midnight starts Monday fresh without erasing Sunday', () => {
  const sunday = new Date(2027, 0, 3, 23, 59, 59, 750);
  const checks = toggleCheckIn(new Map(), sunday, read, sunday);
  assert.equal(untilMidnight(sunday), 250);
  const monday = new Date(sunday.getTime() + untilMidnight(sunday));
  const first = weekFor(monday, 0)[0];
  assert.equal(first.key, '2027-01-04');
  assert.equal(first.isToday, true);
  assert.equal(checkInStatus(checks, sunday, read, monday), 'Done');
  assert.equal(checkInStatus(checks, first.date, read, monday), 'Open');
  assert.equal(checkInStatus(checks, first.date, code, monday), 'Open');
});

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
  const checked = toggleCheckIn(new Map(), current[2].date, read, today);
  const both = toggleCheckIn(checked, previous[2].date, read, today);
  const undone = toggleCheckIn(both, previous[2].date, read, today);
  const back = weekFor(today, 0);
  assert.equal(back[2].isToday, true);
  assert.equal(back[2].future, false);
  assert.equal(back[3].future, true);
  assert.ok(undone.get(back[2].key).has('read'));
  assert.equal(undone.has(previous[2].key), false);
});

test('checking and undoing one habit preserves other habits and dates', () => {
  const dec31 = new Date(2026, 11, 31, 23, 59);
  const jan1 = new Date(2027, 0, 1);
  const today = localDateKey(dec31);
  const tomorrow = localDateKey(jan1);
  const empty = new Map();
  const stretchToday = toggleCheckIn(empty, dec31, stretch, dec31);
  const twoToday = toggleCheckIn(stretchToday, dec31, read, dec31);
  const withTomorrow = toggleCheckIn(twoToday, jan1, stretch, jan1);
  const undone = toggleCheckIn(withTomorrow, dec31, stretch, jan1);

  assert.equal(today, '2026-12-31');
  assert.equal(tomorrow, '2027-01-01');
  assert.deepEqual([...undone.get(today)], ['read']);
  assert.deepEqual([...undone.get(tomorrow)], ['stretch']);
  assert.deepEqual([...withTomorrow.get(today)], ['stretch', 'read']);
  assert.equal(empty.size, 0);
});

test('weekly review counts only done, missed and open days in the selected week', () => {
  const friday = new Date(2027, 0, 1);
  const week = weekFor(friday, 0);
  const checkIns = new Map([
    ['2026-12-27', new Set(['code', 'stretch'])],
    ['2026-12-28', new Set(['code', 'stretch', 'lifting'])],
    ['2026-12-31', new Set(['code'])],
    ['2027-01-02', new Set(['code', 'stretch'])],
  ]);

  // Monday through Friday are due. The adjacent week and the stored weekend marks do not count.
  assert.deepEqual(summarizeHabitWeek(checkIns, week, code, friday), { completed: 2, due: 5 });
  assert.deepEqual(summarizeHabitWeek(checkIns, week, stretch, friday), { completed: 1, due: 5 });
  assert.deepEqual(summarizeHabitWeek(checkIns, weekFor(friday, -1), stretch, friday), { completed: 1, due: 7 });
});

test('weekly review has no days due in a future week or before the first scheduled day', () => {
  const monday = new Date(2027, 0, 4);
  const checkIns = new Map();
  const weekends = { id: 'walk', label: 'Walk', schedule: [{ from: '2027-01-04', weekdayMask: 0b1000001 }] };

  assert.deepEqual(summarizeHabitWeek(checkIns, weekFor(monday, 1), code, monday), { completed: 0, due: 0 });
  assert.deepEqual(summarizeHabitWeek(checkIns, weekFor(monday, 0), weekends, monday), { completed: 0, due: 0 });
});
