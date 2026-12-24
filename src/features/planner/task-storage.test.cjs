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
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, visibility: 'always', weekdayMask: 0, completed: false }]);
  assert.deepEqual(await tasks.list(next), [
    { id, title: 'Read chapter two', dateKey: next, visibility: 'always', weekdayMask: 0, completed: true },
    { id: keep, title: 'Other', dateKey: current, visibility: 'always', weekdayMask: 0, completed: false },
  ]);
  assert.deepEqual((await appointments.list(next)).map((row) => ({ ...row })), [anchor]);

  await tasks.setCompleted(id, next, false);
  ({ tasks, appointments } = reopen());
  assert.equal((await tasks.list(next))[0].completed, false);
  await tasks.remove(id);
  await tasks.remove(id);

  ({ tasks, appointments } = reopen());
  assert.deepEqual(await tasks.list(next), [{ id: keep, title: 'Other', dateKey: current, visibility: 'always', weekdayMask: 0, completed: false }]);
  assert.deepEqual(await tasks.list(current), [{ id: keep, title: 'Other', dateKey: current, visibility: 'always', weekdayMask: 0, completed: false }]);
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
  assert.deepEqual(await tasks.list(tomorrow), [{ id: 'carried', title: 'Still open', dateKey: day, visibility: 'always', weekdayMask: 0, completed: false }]);
  assert.deepEqual(await tasks.list(later), [{ id: 'carried', title: 'Still open', dateKey: day, visibility: 'always', weekdayMask: 0, completed: true }]);
  assert.deepEqual(await tasks.list('2031-01-03'), []);

  await tasks.setCompleted('carried', later, false);
  assert.deepEqual(await tasks.list('2031-01-03'), [{ id: 'carried', title: 'Still open', dateKey: day, visibility: 'always', weekdayMask: 0, completed: false }]);
  await tasks.setCompleted('carried', later, true);
  await tasks.setCompleted('carried', tomorrow, true);
  assert.deepEqual(await tasks.list(tomorrow), [{ id: 'carried', title: 'Still open', dateKey: day, visibility: 'always', weekdayMask: 0, completed: true }]);
  assert.deepEqual(await tasks.list(later), []);
});

test('visibility expires at each local start-date boundary without deleting tasks or completion history', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-task-visibility-'));
  const path = join(directory, 'planner.db');
  let db;
  t.after(() => {
    db?.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  function reopen() {
    db?.close();
    const handle = new DatabaseSync(path);
    db = handle;
    return createTaskStorage(async () => ({
      execAsync: async (query) => handle.exec(query),
      getAllAsync: async (query, ...args) => handle.prepare(query).all(...args),
      runAsync: async (query, ...args) => handle.prepare(query).run(...args),
    }));
  }

  const dateKey = '2028-01-30';
  let store = reopen();
  for (const visibility of ['day', 'month', 'year', 'always']) {
    await store.save(visibility, { title: visibility, dateKey, visibility }, true);
  }
  await assert.rejects(store.save('invalid', { title: 'Invalid', dateKey, visibility: 'week' }, true), /Choose how long/);
  const ids = async (day) => (await store.list(day)).map(({ id }) => id);
  assert.deepEqual(await ids('2028-01-29'), []);
  assert.deepEqual(await ids(dateKey), ['day', 'month', 'year', 'always']);
  assert.deepEqual(await ids('2028-01-31'), ['month', 'year', 'always']);
  assert.deepEqual(await ids('2028-02-01'), ['year', 'always']);
  assert.deepEqual(await ids('2028-12-31'), ['year', 'always']);
  assert.deepEqual(await ids('2029-01-01'), ['always']);

  await store.setCompleted('always', '2028-02-01', true);
  await store.save('always', { title: 'History retained', dateKey, visibility: 'day' }, false);
  store = reopen();
  const finished = (await store.list('2028-02-01')).find(({ id }) => id === 'always');
  assert.deepEqual(finished, { id: 'always', title: 'History retained', dateKey, visibility: 'day', weekdayMask: 0, completed: true });
  assert.deepEqual(await ids('2029-01-01'), []);

  const all = await store.listAll();
  assert.equal(all.length, 4);
  const expired = all.find(({ id }) => id === 'day');
  assert.deepEqual(expired, { id: 'day', title: 'day', dateKey, visibility: 'day', weekdayMask: 0, completed: false });
  await store.save(expired.id, { ...expired, title: 'Extended', visibility: 'always' }, false);
  assert.deepEqual(await ids('2029-01-01'), ['day']);
  assert.equal((await store.listAll()).find(({ id }) => id === 'day').title, 'Extended');
});

test('recurring tasks reopen with date-specific marks and retain history after schedule edits', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-recurring-tasks-'));
  const path = join(directory, 'planner.db');
  let db = new DatabaseSync(path);

  t.after(() => {
  db.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  async function open() {
    const handle = db;
    return {
      execAsync: async (query) => handle.exec(query),
      getAllAsync: async (query, ...args) => handle.prepare(query).all(...args),
      runAsync: async (query, ...args) => handle.prepare(query).run(...args),
    };
  }

  const monday = '2034-01-02';
  const tuesday = '2034-01-03';
  const wednesday = '2034-01-04';
  const nextTuesday = '2034-01-10';
  const values = { title: 'Walk', dateKey: monday, weekdayMask: 0b0000110 };
  let store = createTaskStorage(open);
  await assert.rejects(store.save('walk', { ...values, weekdayMask: 4, visibility: 'day' }, true), /No selected weekday/);
  await store.save('walk', values, true);
  assert.equal((await store.list(monday))[0].completed, false);
  assert.deepEqual((await store.list(tuesday)).map(({ id }) => id), ['walk']);
  await store.setCompleted('walk', tuesday, true, true);
  await store.setCompleted('walk', tuesday, true, true);
  await store.setCompleted('walk', wednesday, true, true);

  db.close();
    db = new DatabaseSync(path);
  store = createTaskStorage(open);
  assert.equal((await store.list(monday))[0].completed, false);
  assert.equal((await store.list(tuesday))[0].completed, true);
  assert.deepEqual(await store.list(wednesday), []);
  assert.equal((await store.list(nextTuesday))[0].completed, false);
  await store.setCompleted('walk', nextTuesday, true, true);

  await assert.rejects(store.save('walk', { ...values, weekdayMask: 0 }, false), /keep earlier completions/);
  assert.equal((await store.listAll())[0].weekdayMask, values.weekdayMask);
  await store.save('walk', { ...values, weekdayMask: 2 }, false);
  assert.equal((await store.list(tuesday))[0].completed, true);
  await store.setCompleted('walk', tuesday, false, true);
  assert.deepEqual(await store.list(tuesday), []);
  assert.equal((await store.list(nextTuesday))[0].completed, true);

  await store.save('walk', { ...values, weekdayMask: 0 }, false);
  assert.equal((await store.list(nextTuesday))[0].completed, true);
  assert.deepEqual(await store.list('2034-01-11'), []);
  await store.save('walk', values, false);
  assert.equal((await store.list(nextTuesday))[0].completed, true);
  assert.equal((await store.list('2034-01-17'))[0].completed, false);
  await store.remove('walk');
  assert.equal(db.prepare('SELECT count(*) AS count FROM planner_task_occurrences').get().count, 0);
});

test('checklist saving is all-or-nothing and retrying the same batch keeps stable task IDs', async () => {
  const db = new DatabaseSync(':memory:');
  const store = createTaskStorage(async () => ({
    execAsync: async (query) => db.exec(query),
    getAllAsync: async (query, ...args) => db.prepare(query).all(...args),
    runAsync: async (query, ...args) => db.prepare(query).run(...args),
  }));
  const values = { title: 'Pack laptop\nFill water bottle\nCheck train times', dateKey: '2034-01-02', weekdayMask: 62 };

  try {
    await assert.rejects(store.saveChecklist('batch', { ...values, weekdayMask: 0 }), /Choose at least one repeat day/);
    assert.deepEqual(await store.listAll(), []);
    db.exec("CREATE TRIGGER deny_bottle BEFORE INSERT ON planner_tasks WHEN new.title = 'Fill water bottle' BEGIN SELECT raise(ABORT, 'failed second item'); END");
    await assert.rejects(store.saveChecklist('batch', values), /failed second item/);
    assert.deepEqual(await store.listAll(), []);
    db.exec('DROP TRIGGER deny_bottle');
    await store.saveChecklist('batch', values);
    await store.saveChecklist('batch', values);
    assert.deepEqual((await store.list(values.dateKey)).map(({ id, title }) => [id, title]), [
      ['batch:0', 'Pack laptop'], ['batch:1', 'Fill water bottle'], ['batch:2', 'Check train times'],
    ]);
    await store.setCompleted('batch:0', values.dateKey, true, true);
    await store.saveChecklist('batch', values);
    assert.equal((await store.list(values.dateKey))[0].completed, true);
    assert.equal((await store.list('2034-01-03'))[0].completed, false);
  } finally {
    db.close();
  }
});
