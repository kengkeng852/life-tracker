const assert = require('node:assert/strict');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('../../storage/appointment-storage.ts');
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

test('moves an appointment across a year boundary, keeps its ID, and orders the day after reopening SQLite', async (t) => {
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
