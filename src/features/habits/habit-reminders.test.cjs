const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createHabitReminderService, habitReminderPrefix, habitReminderDates } = require('./habit-reminders.ts');
const { localDateKey } = require('./checkIns.ts');

test('reminder dates use the effective schedule and local wall clock over the year boundary', () => {
  const now = new Date(2026, 11, 31, 9);
  const habits = [
    { id: 'active', archived: false, schedule: [
      { from: '2026-12-01', weekdayMask: 1 << 4 },
      { from: '2027-01-04', weekdayMask: 1 << 2 },
    ] },
    { id: 'overlap', archived: false, schedule: [{ from: '2026-12-31', weekdayMask: 1 << 4 }] },
    { id: 'archived', archived: true, schedule: [{ from: '2026-12-01', weekdayMask: 127 }] },
  ];
  const dates = habitReminderDates(habits, '08:00', now);
  assert.deepEqual(dates.slice(0, 4).map(localDateKey), ['2027-01-05', '2027-01-07', '2027-01-12', '2027-01-14']);
  assert.ok(dates.every((date) => date.getHours() === 8 && date.getMinutes() === 0));
  assert.equal(dates.length, 9);
  assert.equal(habitReminderDates(habits, '25:30', now).length, 0);
});

test('only a reminder actually queued before its due time suppresses rescheduling today', async () => {
  let settings = null;
  const scheduled = new Map();
  const now = new Date(2026, 11, 31, 10);
  const device = {
    supported: true,
    now: () => now,
    readSettings: async () => settings,
    saveSettings: async (next) => { settings = next; },
    readHabits: async () => [{ id: 'daily', archived: false, schedule: [{ from: '2026-01-01', weekdayMask: 127 }] }],
    permission: async () => true,
    list: async () => [...scheduled.keys()],
    cancel: async (id) => { scheduled.delete(id); },
    schedule: async (id, date) => { scheduled.set(id, date); },
  };
  const scheduledToday = () => [...scheduled.values()].find((date) => localDateKey(date) === localDateKey(now));
  let service = createHabitReminderService(device);
  await service.setTime('08:00');
  assert.equal(scheduledToday(), undefined);
  await service.setTime('18:00');
  assert.equal(scheduledToday()?.getHours(), 18);

  // Simulate the OS removing the delivered notification and a subsequent process restart.
  now.setHours(19);
  for (const [id, date] of scheduled) if (date <= now) scheduled.delete(id);
  service = createHabitReminderService(device);
  await service.setTime('20:00');
  await service.refresh();
  assert.equal(scheduledToday(), undefined);
  now.setDate(now.getDate() + 1);
  await service.refresh();
  assert.equal(scheduledToday()?.getHours(), 20);

  // Canceling a pending reminder before it is due leaves the date available.
  await service.setTime(null);
  now.setHours(21);
  await service.setTime('22:00');
  assert.equal(scheduledToday()?.getHours(), 22);

  // The next day's prequeued reminder can also fire without any intervening refresh.
  now.setDate(now.getDate() + 1);
  now.setHours(23);
  for (const [id, date] of scheduled) if (date <= now) scheduled.delete(id);
  service = createHabitReminderService(device);
  await service.refresh();
  await service.setTime(null);
  await service.setTime('23:30');
  assert.equal(scheduledToday(), undefined);
});

test('refresh preserves a late native reminder and permits replacement after cancellation', async () => {
  let settings = null;
  const scheduled = new Map();
  const now = new Date(2026, 11, 31, 7, 59);
  const daily = { id: 'daily', archived: false, schedule: [{ from: '2026-01-01', weekdayMask: 127 }] };
  let habits = [daily];
  let allowed = true;
  let failCancel = false;
  const service = createHabitReminderService({
    supported: true,
    now: () => now,
    readSettings: async () => settings,
    saveSettings: async (next) => { settings = next; },
    readHabits: async () => habits,
    permission: async () => allowed,
    list: async () => [...scheduled.keys()],
    cancel: async (id) => {
      if (failCancel) throw new Error('Cancellation failed');
      scheduled.delete(id);
    },
    schedule: async (id, date) => { scheduled.set(id, date); },
  });
  const scheduledToday = () => [...scheduled.values()]
    .filter((date) => localDateKey(date) === localDateKey(now))
    .map((date) => date.getHours());
  await service.setTime('08:00');
  now.setHours(8, 1);
  await service.refresh();
  assert.deepEqual(scheduledToday(), [8]);
  assert.equal(service.getSnapshot().skippedDate, null);

  failCancel = true;
  await service.setTime('09:00');
  assert.equal(service.getSnapshot().phase, 'error');
  assert.deepEqual(scheduledToday(), [8]);
  failCancel = false;
  await service.refresh();
  assert.deepEqual(scheduledToday(), [9]);

  now.setHours(9, 1);
  habits = [{ ...daily, archived: true }];
  await service.refresh();
  assert.deepEqual(scheduledToday(), []);
  assert.equal(service.getSnapshot().skippedDate, null);
  habits = [daily];
  await service.setTime('10:00');
  assert.deepEqual(scheduledToday(), [10]);

  now.setHours(10, 1);
  allowed = false;
  await service.refresh();
  assert.deepEqual(scheduledToday(), []);
  assert.equal(service.getSnapshot().phase, 'blocked');
  assert.equal(service.getSnapshot().skippedDate, null);
});

test('permission denial stays off, then refresh, reschedule and archive reconcile only owned notifications', async () => {
  const now = new Date(2026, 11, 31, 7);
  let settings = null;
  let granted = false;
  let requests = 0;
  let writes = 0;
  let failCancel = false;
  const active = { id: 'test', archived: false, schedule: [{ from: '2026-01-01', weekdayMask: 127 }] };
  let habits = [active, { ...active, id: 'overlap' }];
  const scheduled = new Map([['unrelated', new Date(2027, 0, 1)]]);
  const service = createHabitReminderService({
    supported: true,
    now: () => now,
    readSettings: async () => settings,
    saveSettings: async (next) => { settings = next; },
    readHabits: async () => habits,
    async permission(ask) { if (ask) requests += 1; return granted; },
    list: async () => [...scheduled.keys()],
    cancel: async (id) => {
      if (failCancel) throw new Error('Cancellation failed');
      scheduled.delete(id);
    },
    schedule: async (id, date) => { writes += 1; scheduled.set(id, date); },
  });
  const ours = () => [...scheduled].filter(([id]) => id.startsWith(habitReminderPrefix)).map(([, date]) => date);
  await service.refresh();
  assert.equal(requests, 0);
  await service.setTime('08:00');
  assert.equal(requests, 1);
  assert.equal(service.getSnapshot().phase, 'blocked');
  assert.equal(settings, null);
  assert.equal(ours().length, 0);

  granted = true;
  await service.setTime('08:00');
  assert.equal(ours().length, 35);
  await service.refresh();
  assert.equal(writes, 35);
  await service.setTime('09:15');
  assert.equal(ours().length, 35);
  assert.ok(ours().every((date) => date.getHours() === 9 && date.getMinutes() === 15));
  now.setHours(10);
  for (const [id, date] of scheduled) if (date <= now) scheduled.delete(id);
  await service.setTime('10:30');
  await service.refresh();
  assert.equal(ours().length, 34);
  assert.ok(ours().every((date) => localDateKey(date) !== localDateKey(now)));
  habits = [{ ...active, archived: true }];
  await service.refresh();
  assert.equal(ours().length, 0);
  habits = [active];
  await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(ours().length, 34);
  failCancel = true;
  await service.setTime(null);
  assert.equal(service.getSnapshot().phase, 'error');
  assert.equal(service.getSnapshot().time, null);
  assert.equal(ours().length, 34);
  failCancel = false;
  await service.refresh();
  assert.equal(ours().length, 0);
  assert.deepEqual([...scheduled.keys()], ['unrelated']);
  assert.equal(service.getSnapshot().time, null);
});
