const assert = require('node:assert/strict');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('../../storage/appointment-storage.ts');
const { createTaskStorage } = require('../../storage/task-storage.ts');

test('dated tasks and appointments reopen independently across a full task lifecycle', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-tasks-'));
  const path = join(directory, 'planner.db');
  let connection;

  function reopen() {
    connection?.close();
    const db = new DatabaseSync(path);
    connection = db;
    const open = async () => ({
      execAsync: async (query) => db.exec(query),
      getAllAsync: async (query, ...args) => db.prepare(query).all(...args),
      runAsync: async (query, ...args) => db.prepare(query).run(...args),
    });
    return { tasks: createTaskStorage(open), appointments: createAppointmentStorage(open) };
  }

  t.after(() => {
    connection?.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  let { tasks, appointments } = reopen();
  const current = '2026-12-31';
  const next = '2027-01-01';
  const id = await tasks.newId();
  const keep = await tasks.newId();
  const anchor = { id, title: 'Doctor visit', dateKey: next, time: '08:00' };
  await appointments.save(id, anchor, true);
  await assert.rejects(tasks.save(id, { title: '', dateKey: current }, true), /Enter a task title/);
  await assert.rejects(tasks.save(id, { title: 'Do this', dateKey: '2027-02-29' }, true), /valid date/);
  await tasks.save(id, { title: ' Read ', dateKey: current }, true);
  await tasks.save(keep, { title: 'Other', dateKey: current }, true);
  await tasks.setCompleted(id, true);
  await tasks.save(id, { title: 'Read chapter two', dateKey: next }, false);

  ({ tasks, appointments } = reopen());
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, completed: false }]);
  assert.deepEqual(await tasks.list(next), [{ id, title: 'Read chapter two', dateKey: next, completed: true }]);
  assert.deepEqual((await appointments.list(next)).map((row) => ({ ...row })), [anchor]);

  await tasks.setCompleted(id, false);
  ({ tasks, appointments } = reopen());
  assert.equal((await tasks.list(next))[0].completed, false);
  await tasks.remove(id);
  await tasks.remove(id);

  ({ tasks, appointments } = reopen());
  assert.deepEqual(await tasks.list(next), []);
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, completed: false }]);
  assert.deepEqual((await appointments.list(next)).map((row) => ({ ...row })), [anchor]);
});
