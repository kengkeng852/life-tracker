const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('./appointment-storage.ts');
const { exportBackup, restoreBackup } = require('./backup.ts');
const { createCheckInStorage } = require('./checkInStorage.ts');
const { createTaskStorage } = require('./task-storage.ts');

function fixture(t, directory, { truncateTextBindings = false } = {}) {
  const connections = [];
  function bind(params) {
    return truncateTextBindings
      ? params.map((value) => typeof value === 'string' ? value.split('\0')[0] : value)
      : params;
  }
  function openFixtureDatabase(name) {
    const db = new DatabaseSync(directory ? join(directory.path, name) : ':memory:');
    connections.push(db);
    return {
      db,
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...params) => db.prepare(sql).all(...bind(params)),
      runAsync: async (sql, ...params) => db.prepare(sql).run(...bind(params)),
      async withTransactionAsync(work) {
        db.exec('BEGIN');
        try {
          await work();
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    };
  }

  const habitsDb = openFixtureDatabase('habits.db');
  const plannerDb = openFixtureDatabase('planner.db');
  const habits = createCheckInStorage(async () => habitsDb);
  const tasks = createTaskStorage(async () => plannerDb);
  const appointments = createAppointmentStorage(async () => plannerDb);
  function close() {
    for (const connection of connections.splice(0)) connection.close();
  }
  if (directory) directory.close.push(close);
  else t.after(close);
  return {
    habitsDb, plannerDb, habits, tasks, appointments, close,
    exportJson: () => exportBackup(habits, tasks, appointments),
    restoreJson: (json) => restoreBackup(json, habits, tasks, appointments),
  };
}

function fixtureDirectory(t) {
  const directory = { path: mkdtempSync(join(tmpdir(), 'kengy backup test-')), close: [] };
  t.after(() => {
    for (const close of directory.close) close();
    rmSync(directory.path, { recursive: true, force: true });
  });
  return directory;
}

const seedHabits = [
  { id: 'stretch', label: 'Stretch', name_key: 'stretch', archived: 0 },
  { id: 'meditate', label: 'Meditate', name_key: 'meditate', archived: 0 },
  { id: 'read', label: 'Read', name_key: 'read', archived: 0 },
  { id: 'code', label: 'Code', name_key: 'code', archived: 0 },
];
const seedSchedules = [
  { habit_id: 'code', effective_from: '0000-01-01', weekday_mask: 62 },
  { habit_id: 'meditate', effective_from: '0000-01-01', weekday_mask: 127 },
  { habit_id: 'read', effective_from: '0000-01-01', weekday_mask: 127 },
  { habit_id: 'stretch', effective_from: '0000-01-01', weekday_mask: 127 },
];

const firstDay = '2027-12-31';
const nextDay = '2028-01-01';
const leapDay = '2028-02-29';
const recurringTitle = 'Read "chapter two" 📚';

async function populateFixture({ habits, tasks, appointments, habitsDb }) {
  await habits.saveHabit({ id: 'habit-z', creating: true, label: 'Café', from: firstDay, weekdayMask: 32 });
  await habits.save({ dateKey: firstDay, habitId: 'habit-z', done: true });
  await habits.saveHabit({ id: 'habit-z', creating: false, label: 'Café', from: nextDay, weekdayMask: 1 });
  await habits.changeHabitLifecycle({ action: 'archive', id: 'habit-z' });
  await habits.save({ dateKey: nextDay, habitId: 'lifting', done: true });
  // A historical check-in can outlive the corresponding habit definition.
  habitsDb.db.exec("INSERT INTO habit_check_ins VALUES ('2026-02-15', 'legacy-id')");

  await tasks.save('task-z', { title: recurringTitle, dateKey: firstDay, weekdayMask: 127 }, true);
  await tasks.setCompleted('task-z', firstDay, true, true);
  await tasks.setCompleted('task-z', leapDay, true, true);
  await tasks.save('task-z', { title: recurringTitle, dateKey: nextDay, weekdayMask: 32 }, false);
  await tasks.save('task-a', { title: 'One-off', dateKey: firstDay, visibility: 'day' }, true);
  await tasks.setCompleted('task-a', nextDay, true);
  await tasks.save('task-converted', { title: 'Converted to one-off', dateKey: firstDay, weekdayMask: 127 }, true);
  await tasks.setCompleted('task-converted', firstDay, true, true);
  await tasks.save('task-converted', { title: 'Converted to one-off', dateKey: nextDay }, false);
  await appointments.save('event-x', { title: 'Last appointment', dateKey: leapDay, time: '00:05' }, true);
}

test('exports all SQLite record types with IDs, local dates, history, and nulls', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  assert.deepEqual(JSON.parse(await source.exportJson()), {
    version: 1,
    habits: {
      habits: [...seedHabits, { id: 'habit-z', label: 'Café', name_key: 'café', archived: 1 }],
      schedules: [seedSchedules[0],
        { habit_id: 'habit-z', effective_from: firstDay, weekday_mask: 32 },
        { habit_id: 'habit-z', effective_from: nextDay, weekday_mask: 1 },
        ...seedSchedules.slice(1)],
      checkIns: [
        { date_key: '2026-02-15', habit_id: 'legacy-id' },
        { date_key: firstDay, habit_id: 'habit-z' },
        { date_key: nextDay, habit_id: 'lifting' },
      ],
    },
    planner: {
      tasks: [
        { id: 'task-z', title: recurringTitle, date_key: nextDay, completed: 0, completed_on: null, visibility: 'always', weekday_mask: 32 },
        { id: 'task-a', title: 'One-off', date_key: firstDay, completed: 0, completed_on: nextDay, visibility: 'day', weekday_mask: 0 },
        { id: 'task-converted', title: 'Converted to one-off', date_key: nextDay, completed: 0, completed_on: firstDay, visibility: 'always', weekday_mask: 0 },
      ],
      taskOccurrences: [{ task_id: 'task-z', date_key: firstDay }, { task_id: 'task-z', date_key: leapDay }],
      appointments: [{ id: 'event-x', title: 'Last appointment', date_key: leapDay, time: '00:05' }],
    },
  });
});

test('initializes unused databases and exports arrays for empty tables', async (t) => {
  const { exportJson, habitsDb } = fixture(t);
  assert.deepEqual(JSON.parse(await exportJson()), {
    version: 1,
    habits: { habits: seedHabits, schedules: seedSchedules, checkIns: [] },
    planner: { tasks: [], taskOccurrences: [], appointments: [] },
  });
  habitsDb.db.exec('DELETE FROM habit_schedules; DELETE FROM habits;');
  assert.deepEqual(JSON.parse(await exportJson()).habits, { habits: [], schedules: [], checkIns: [] });
});

test('runs existing migrations before exporting a legacy completion and check-in', async (t) => {
  const { habitsDb, plannerDb, exportJson } = fixture(t);
  habitsDb.db.exec(`
    CREATE TABLE habit_check_ins (date_key TEXT NOT NULL, habit_id TEXT NOT NULL, PRIMARY KEY (date_key, habit_id));
    INSERT INTO habit_check_ins VALUES ('2026-12-31', 'stretch');
  `);
  plannerDb.db.exec(`
    CREATE TABLE planner_tasks (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, date_key TEXT NOT NULL, completed INTEGER NOT NULL);
    INSERT INTO planner_tasks VALUES ('legacy', 'Keep me', '2026-12-31', 1);
  `);

  const { habits, planner } = JSON.parse(await exportJson());
  assert.deepEqual(habits.checkIns, [{ date_key: '2026-12-31', habit_id: 'stretch' }]);
  assert.deepEqual(habits.habits, seedHabits);
  assert.deepEqual(planner.tasks, [{
    id: 'legacy', title: 'Keep me', date_key: '2026-12-31', completed: 0,
    completed_on: '2026-12-31', visibility: 'always', weekday_mask: 0,
  }]);
});

test('waits for a running habit transaction and exports its committed state', async (t) => {
  const { habits, habitsDb, exportJson } = fixture(t);
  const dateKey = '2027-12-31';
  await habits.save({ dateKey, habitId: 'stretch', done: true });
  await habits.changeHabitLifecycle({ action: 'archive', id: 'stretch' });

  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const write = habitsDb.runAsync;
  habitsDb.runAsync = async (sql, ...params) => {
    const result = await write(sql, ...params);
    if (sql.startsWith('DELETE FROM habit_check_ins')) {
      paused.resolve();
      await resume.promise;
    }
    return result;
  };

  const deleting = habits.changeHabitLifecycle({ action: 'delete', id: 'stretch', confirmedCheckIns: 1 });
  await paused.promise;
  let json;
  const exporting = exportJson().then((result) => { json = result; });
  try {
    await new Promise(setImmediate);
    assert.equal(json, undefined);
  } finally {
    resume.resolve();
    await Promise.all([deleting, exporting]);
  }
  assert.deepEqual(JSON.parse(json).habits, {
    habits: seedHabits.slice(1), schedules: seedSchedules.slice(0, -1), checkIns: [],
  });
});

test('rejects a failed snapshot and can retry the complete export', async (t) => {
  const { habits, plannerDb, exportJson } = fixture(t);
  await habits.save({ dateKey: '2027-12-31', habitId: 'stretch', done: true });
  await exportJson();

  const read = plannerDb.getAllAsync;
  plannerDb.getAllAsync = async () => { throw new Error('fixture read failed'); };
  await assert.rejects(exportJson(), /fixture read failed/);
  plannerDb.getAllAsync = read;
  const backup = JSON.parse(await exportJson());
  assert.deepEqual(backup.habits.checkIns, [{ date_key: '2027-12-31', habit_id: 'stretch' }]);
  assert.deepEqual(backup.planner, { tasks: [], taskOccurrences: [], appointments: [] });
});

test('restores the complete export over pristine seeds and preserves data after reopening', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  for (const id of ['stretch', 'read']) {
    await source.habits.changeHabitLifecycle({ action: 'archive', id });
    await source.habits.changeHabitLifecycle({ action: 'delete', id, confirmedCheckIns: 0 });
  }
  await source.habits.saveHabit({ id: 'stretch', creating: true, label: 'Mobility', from: leapDay, weekdayMask: 127 });
  const backup = await source.exportJson();
  const directory = fixtureDirectory(t);
  const target = fixture(t, directory);
  assert.deepEqual((await target.habits.load()).habits.map(({ id }) => id), seedHabits.map(({ id }) => id));
  await target.restoreJson(backup);
  target.close();

  const reopened = fixture(t, directory);
  assert.equal(await reopened.exportJson(), backup);
  assert.deepEqual(await reopened.habits.load(), await source.habits.load());
  assert.deepEqual(await reopened.tasks.list(firstDay), await source.tasks.list(firstDay));
  assert.deepEqual(await reopened.tasks.list(leapDay), await source.tasks.list(leapDay));
  assert.deepEqual(await reopened.appointments.list(leapDay), await source.appointments.list(leapDay));
});

test('restores stored calendar dates across time zones on an unopened installation', async (t) => {
  const source = fixture(t);
  await source.exportJson();
  // This date exists in the calendar but did not occur locally in Pacific/Apia.
  source.plannerDb.db.exec("INSERT INTO planner_appointments VALUES ('old', 'Past event', '2011-12-30', '14:00')");
  const backup = await source.exportJson();
  const target = fixture(t, fixtureDirectory(t));
  const originalZone = process.env.TZ;
  process.env.TZ = 'Pacific/Apia';
  try {
    await target.restoreJson(backup);
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
  assert.equal(await target.exportJson(), backup);
});

test('restores embedded NUL text when the native binder truncates strings', async (t) => {
  const source = fixture(t);
  await source.habits.saveHabit({ id: 'habit\0text', creating: true, label: 'Before\0After', from: firstDay, weekdayMask: 127 });
  await source.habits.save({ dateKey: firstDay, habitId: 'habit\0text', done: true });
  await source.tasks.save('task\0text', { title: 'Before\0After', dateKey: firstDay, weekdayMask: 127 }, true);
  await source.tasks.setCompleted('task\0text', firstDay, true, true);
  await source.appointments.save('event\0text', { title: 'Before\0After', dateKey: firstDay, time: '13:20' }, true);
  const backup = await source.exportJson();
  const saved = JSON.parse(backup);
  assert.equal(saved.habits.habits.at(-1).name_key, 'before\0after');
  assert.equal(saved.planner.tasks[0].title, 'Before\0After');
  assert.equal(saved.planner.appointments[0].title, 'Before\0After');

  const target = fixture(t, fixtureDirectory(t), { truncateTextBindings: true });
  await target.restoreJson(backup);
  assert.equal(await target.exportJson(), backup);
});

test('restores text already truncated on an earlier native save', async (t) => {
  const source = fixture(t, undefined, { truncateTextBindings: true });
  await source.habits.saveHabit({ id: 'habit-trailing', creating: true, label: 'Walk \0outside', from: firstDay, weekdayMask: 127 });
  await source.habits.saveHabit({ id: 'habit-empty', creating: true, label: '\0Outside', from: firstDay, weekdayMask: 127 });
  await source.tasks.save('task-trailing', { title: 'Read \0a book', dateKey: firstDay }, true);
  await source.tasks.saveChecklist('checklist', { title: 'Keep\0this', dateKey: firstDay, weekdayMask: 127 });
  await source.appointments.save('event-empty', { title: '\0Meet', dateKey: firstDay, time: '13:20' }, true);
  const backup = await source.exportJson();
  const saved = JSON.parse(backup);
  assert.deepEqual(saved.habits.habits.slice(-2).map(({ label, name_key }) => [label, name_key]), [['Walk ', 'walk '], ['', '']]);
  assert.equal(saved.planner.tasks[0].title, 'Read ');
  assert.equal(saved.planner.tasks[1].title, 'Keep\0this');
  assert.equal(saved.planner.appointments[0].title, '');

  const target = fixture(t, fixtureDirectory(t), { truncateTextBindings: true });
  await target.restoreJson(backup);
  assert.equal(await target.exportJson(), backup);
});

test('rejects malformed backups before opening either store', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  const backup = await source.exportJson();
  const unopened = () => assert.fail('opened a store for a malformed backup');
  const habits = createCheckInStorage(unopened);
  const tasks = createTaskStorage(unopened);
  const appointments = createAppointmentStorage(unopened);
  const restore = (json) => restoreBackup(json, habits, tasks, appointments);

  await assert.rejects(restore('{'), /invalid backup/i);
  for (const mutate of [
    (data) => { data.version = 2; },
    (data) => { delete data.planner.appointments; },
    (data) => { data.habits.habits[0].archived = '0'; },
    (data) => { data.habits.habits[0].name_key = 'lifting'; },
    (data) => { data.habits.habits[0].name_key = 'unrelated'; },
    (data) => { Object.assign(data.habits.habits[0], { label: 'A'.repeat(37), name_key: 'a'.repeat(37) }); },
    (data) => { data.habits.schedules[0].habit_id = 'missing'; },
    (data) => { data.habits.schedules.push(data.habits.schedules[0]); },
    (data) => { data.habits.schedules.pop(); },
    (data) => { data.habits.checkIns[0].date_key = '2026-02-30'; },
    (data) => { data.planner.tasks[0].weekday_mask = 128; },
    (data) => { data.planner.tasks[0].title = null; },
    (data) => { data.planner.tasks[0].title = 'A'.repeat(121); },
    (data) => { data.planner.tasks[1].visibility = 'toString'; },
    (data) => { data.planner.tasks[1].completed_on = '2027-12-32'; },
    (data) => { data.planner.taskOccurrences[0].task_id = 'missing'; },
    (data) => { data.planner.appointments[0].title = 'A'.repeat(121); },
    (data) => { data.planner.appointments[0].time = '24:00'; },
  ]) {
    const data = JSON.parse(backup);
    mutate(data);
    await assert.rejects(restore(JSON.stringify(data)), /invalid backup/i);
  }
});

test('rejects each populated target without overwriting its saved data', async (t) => {
  const source = fixture(t);
  const backup = await source.exportJson();
  for (const occupy of [
    ({ habits }) => habits.changeHabitLifecycle({ action: 'archive', id: 'stretch' }),
    ({ habits }) => habits.save({ dateKey: firstDay, habitId: 'lifting', done: true }),
    ({ tasks }) => tasks.save('local', { title: 'Keep this task', dateKey: firstDay }, true),
    ({ appointments }) => appointments.save('local', { title: 'Keep this event', dateKey: leapDay, time: '13:20' }, true),
  ]) {
    const target = fixture(t, fixtureDirectory(t));
    await occupy(target);
    const before = await target.exportJson();
    await assert.rejects(target.restoreJson(backup), /clean installation/i);
    assert.equal(await target.exportJson(), before);
  }
});

test('rejects legacy targets before migrations can change occupied tables', async (t) => {
  const source = fixture(t);
  const backup = await source.exportJson();
  const target = fixture(t, fixtureDirectory(t));
  target.plannerDb.db.exec(`
    CREATE TABLE planner_tasks (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, date_key TEXT NOT NULL, completed INTEGER NOT NULL);
    INSERT INTO planner_tasks VALUES ('local', 'Keep this task', '2026-12-31', 1);
  `);
  const readLegacyTasks = () => target.plannerDb.db.prepare('SELECT * FROM planner_tasks').all();
  const before = readLegacyTasks();
  await assert.rejects(target.restoreJson(backup), /clean installation/i);
  assert.deepEqual(readLegacyTasks(), before);
});

test('rolls back all six tables when a write fails and can retry on the same connections', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  const backup = await source.exportJson();
  const target = fixture(t, fixtureDirectory(t));
  const before = await target.exportJson();
  target.plannerDb.db.exec(`
    CREATE TRIGGER fail_restore BEFORE INSERT ON planner_appointments
    BEGIN SELECT raise(ABORT, 'fixture restore failed'); END;
  `);
  await assert.rejects(target.restoreJson(backup), /fixture restore failed/);
  assert.equal(await target.exportJson(), before);
  target.plannerDb.db.exec('DROP TRIGGER fail_restore');
  await target.restoreJson(backup);
  assert.equal(await target.exportJson(), backup);
});

test('refuses a WAL target because both databases must commit together', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  const target = fixture(t, fixtureDirectory(t));
  const before = await target.exportJson();
  target.plannerDb.db.exec('PRAGMA journal_mode = WAL');
  await assert.rejects(target.restoreJson(await source.exportJson()), /durable rollback journals/i);
  assert.equal(await target.exportJson(), before);
});
