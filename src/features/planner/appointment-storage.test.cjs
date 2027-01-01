const assert = require('node:assert/strict');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('../../storage/appointment-storage.ts');
const { createTaskStorage } = require('../../storage/task-storage.ts');
const { normalizeAppointment } = require('./appointment.ts');

test('validates local calendar dates, 24-hour times, and event titles', () => {
  const valid = { title: '  First appointment  ', dateKey: '2028-02-29', time: '09:05' };
  assert.deepEqual(normalizeAppointment(valid), { appointment: { ...valid, title: 'First appointment' } });

  for (const dateKey of ['2027-02-29', '2026-04-31', '2026-2-01', '0000-01-01']) {
    assert.equal(normalizeAppointment({ ...valid, dateKey }).error, 'Enter a valid date in YYYY-MM-DD format.');
  }
  for (const time of ['24:00', '07:60', '9:15', '12:05 PM']) {
    assert.equal(normalizeAppointment({ ...valid, time }).error, 'Enter a time in 24-hour HH:MM format.');
  }
  assert.equal(normalizeAppointment({ ...valid, title: '   ' }).error, 'Enter an event title.');
  assert.equal(normalizeAppointment({ ...valid, title: 'a'.repeat(121) }).error, 'Keep the event title within 120 characters.');
});

function appointmentDatabase(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-events-'));
  const path = join(directory, 'appointments.db');
  let db;

  t.after(() => {
    db?.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  async function open() {
    db?.close();
    db = new DatabaseSync(path);
    const handle = db;
    return {
      execAsync: async (sql) => handle.exec(sql),
      getAllAsync: async (sql, ...args) => handle.prepare(sql).all(...args),
      runAsync: async (sql, ...args) => handle.prepare(sql).run(...args),
    };
  }
  return open;
}

test('moves an appointment across a year boundary, keeps its ID, and orders the day after reopening SQLite', async (t) => {
  const open = appointmentDatabase(t);
  const firstDay = '2026-12-31';
  const nextDay = '2027-01-01';
  const timeline = createAppointmentStorage(open);
  const movedId = await timeline.newId();
  const laterId = await timeline.newId();
  const moved = { title: "Doctor's visit", dateKey: firstDay, time: '16:00' };
  const later = { title: 'Dinner', dateKey: nextDay, time: '19:00' };

  await timeline.save(movedId, moved, true);
  await timeline.save(movedId, moved, true);
  assert.equal((await timeline.list(firstDay)).length, 1);
  await assert.rejects(timeline.save(movedId, { ...moved, time: '24:00' }, false), RangeError);
  assert.equal((await timeline.list(firstDay))[0].time, '16:00');
  await timeline.save(laterId, later, true);
  await timeline.save(movedId, { ...moved, dateKey: nextDay }, false);

  const reopened = createAppointmentStorage(open);
  assert.deepEqual(await reopened.list(firstDay), []);
  assert.deepEqual((await reopened.list(nextDay)).map((event) => [event.id, event.title]), [
    [movedId, "Doctor's visit"], [laterId, 'Dinner'],
  ]);
  await reopened.save(movedId, moved, false);
  assert.deepEqual((await reopened.list(firstDay)).map((event) => event.id), [movedId]);
  assert.deepEqual((await reopened.list(nextDay)).map((event) => event.id), [laterId]);
});

test('deletes only the selected event and survives a retry and SQLite reopen', async (t) => {
  const open = appointmentDatabase(t);
  const originalDay = '2026-12-31';
  const destination = '2027-01-01';
  const appointments = createAppointmentStorage(open);
  const target = { title: 'Checkup', dateKey: originalDay, time: '14:00' };
  const companion = { title: 'Dinner', dateKey: destination, time: '19:00' };
  const separateDay = { title: 'Breakfast', dateKey: '2027-01-02', time: '08:00' };
  await appointments.save('target', target, true);
  await appointments.save('same-day', companion, true);
  await appointments.save('another-day', separateDay, true);
  await appointments.save('target', { ...target, dateKey: destination }, false);
  assert.deepEqual(await appointments.list(originalDay), []);

  await createTaskStorage(open).save('target', { title: 'Pack insurance card', dateKey: destination }, true);
  const removal = createAppointmentStorage(open);
  await removal.remove('target');
  await removal.remove('target');

  const reopened = createAppointmentStorage(open);
  assert.deepEqual((await reopened.list(destination)).map((row) => ({ ...row })), [{ id: 'same-day', ...companion }]);
  assert.deepEqual((await reopened.list(separateDay.dateKey)).map((row) => ({ ...row })), [{ id: 'another-day', ...separateDay }]);
  assert.equal((await createTaskStorage(open).list(destination))[0].title, 'Pack insurance card');
});

test('keeps legacy starts and preserves an optional end when moving or reopening an event', async (t) => {
  const open = appointmentDatabase(t);
  const db = await open();
  await db.execAsync(`
    CREATE TABLE planner_appointments (id TEXT PRIMARY KEY, title TEXT, date_key TEXT, time TEXT);
    INSERT INTO planner_appointments VALUES ('legacy', 'Meet', '2026-12-31', '09:30');
  `);
  const store = createAppointmentStorage(open);
  const [legacy] = await store.list('2026-12-31');
  assert.deepEqual({ ...legacy }, { id: 'legacy', title: 'Meet', dateKey: '2026-12-31', time: '09:30' });
  const moved = { ...legacy, dateKey: '2027-01-01', endTime: '10:15' };
  await assert.rejects(store.save(legacy.id, { ...moved, endTime: '09:15' }, false), RangeError);
  await store.save(legacy.id, moved, false);
  const reopened = createAppointmentStorage(open);
  assert.deepEqual((await reopened.list('2027-01-01')).map((row) => ({ ...row })), [moved]);
  await reopened.save(legacy.id, { ...moved, endTime: '' }, false);
  assert.equal((await reopened.list('2027-01-01'))[0].endTime, undefined);
});
