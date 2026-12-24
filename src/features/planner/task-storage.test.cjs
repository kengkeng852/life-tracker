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
  await tasks.setCompleted(id, current, true);
  await tasks.save(id, { title: 'Read chapter two', dateKey: next }, false);

  ({ tasks, appointments } = reopen());
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, completed: false }]);
  assert.deepEqual(await tasks.list(next), [
    { id, title: 'Read chapter two', dateKey: next, completed: true },
    { id: keep, title: 'Other', dateKey: current, completed: false },
  ]);
  assert.deepEqual((await appointments.list(next)).map((row) => ({ ...row })), [anchor]);

  await tasks.setCompleted(id, next, false);
  ({ tasks, appointments } = reopen());
  assert.equal((await tasks.list(next))[0].completed, false);
  await tasks.remove(id);
  await tasks.remove(id);

  ({ tasks, appointments } = reopen());
  assert.deepEqual(await tasks.list(next), [{ id: keep, title: 'Other', dateKey: current, completed: false }]);
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, completed: false }]);
  assert.deepEqual((await appointments.list(next)).map((row) => ({ ...row })), [anchor]);
});

test('migrates legacy completions and keeps one completion date for a carried task across reopen', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-task-carryover-'));
  const path = join(directory, 'planner.db');
  let db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  const day = '2030-12-31';
  const tomorrow = '2031-01-01';
  const later = '2031-01-02';
  db.exec(
    "CREATE TABLE planner_tasks (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, date_key TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)));" +
    "INSERT INTO planner_tasks VALUES ('legacy', 'Completed before upgrade', '2030-12-31', 1), ('carried', 'Still open', '2030-12-31', 0);"
  );

  function store() {
    const handle = db;
    return createTaskStorage(async () => ({
      execAsync: async (query) => handle.exec(query),
      getAllAsync: async (query, ...args) => handle.prepare(query).all(...args),
      runAsync: async (query, ...args) => handle.prepare(query).run(...args),
    }));
  }

  let tasks = store();
  assert.deepEqual((await tasks.list(day)).map(({ id, completed }) => [id, completed]), [['legacy', true], ['carried', false]]);
  await tasks.setCompleted('legacy', day, false);
  tasks = store();
  assert.equal((await tasks.list(day))[0].completed, false);
  await tasks.remove('legacy');
  for (const key of [day, tomorrow, later]) assert.deepEqual((await tasks.list(key)).map(({ id }) => id), ['carried']);

  await tasks.setCompleted('carried', later, true);
  await tasks.setCompleted('carried', '2031-01-03', true);
  await tasks.setCompleted('carried', tomorrow, false);
  db.close();
  db = new DatabaseSync(path);
  tasks = store();
  assert.deepEqual(await tasks.list(tomorrow), [{ id: 'carried', title: 'Still open', dateKey: day, completed: false }]);
  assert.deepEqual(await tasks.list(later), [{ id: 'carried', title: 'Still open', dateKey: day, completed: true }]);
  assert.deepEqual(await tasks.list('2031-01-03'), []);

  await tasks.setCompleted('carried', later, false);
  assert.deepEqual(await tasks.list('2031-01-03'), [{ id: 'carried', title: 'Still open', dateKey: day, completed: false }]);
  await tasks.setCompleted('carried', later, true);
  await tasks.setCompleted('carried', tomorrow, true);
  assert.deepEqual(await tasks.list(tomorrow), [{ id: 'carried', title: 'Still open', dateKey: day, completed: true }]);
  assert.deepEqual(await tasks.list(later), []);
});
