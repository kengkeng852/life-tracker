const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('./appointment-storage.ts');
const { exportBackup } = require('./backup.ts');
const { createCheckInStorage } = require('./checkInStorage.ts');
const { createTaskStorage } = require('./task-storage.ts');

function fixture(t) {
  function openFixtureDatabase() {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    return {
      db,
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...params) => db.prepare(sql).all(...params),
      runAsync: async (sql, ...params) => db.prepare(sql).run(...params),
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

  const habitsDb = openFixtureDatabase();
  const plannerDb = openFixtureDatabase();
  const habits = createCheckInStorage(async () => habitsDb);
  const tasks = createTaskStorage(async () => plannerDb);
  const appointments = createAppointmentStorage(async () => plannerDb);
  return { habitsDb, plannerDb, habits, tasks, appointments, exportJson: () => exportBackup(habits, tasks, appointments) };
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

test('exports all SQLite record types with IDs, local dates, history, and nulls', async (t) => {
  const { habits, tasks, appointments, habitsDb, exportJson } = fixture(t);
  const firstDay = '2027-12-31';
  const nextDay = '2028-01-01';
  const leapDay = '2028-02-29';

  await habits.saveHabit({ id: 'habit-z', creating: true, label: 'Café', from: firstDay, weekdayMask: 32 });
  await habits.save({ dateKey: firstDay, habitId: 'habit-z', done: true });
  await habits.saveHabit({ id: 'habit-z', creating: false, label: 'Café', from: nextDay, weekdayMask: 1 });
  await habits.changeHabitLifecycle({ action: 'archive', id: 'habit-z' });
  await habits.save({ dateKey: nextDay, habitId: 'lifting', done: true });
  // A historical check-in can outlive the corresponding habit definition.
  habitsDb.db.exec("INSERT INTO habit_check_ins VALUES ('2026-02-15', 'legacy-id')");

  const recurringTitle = 'Read "chapter two" 📚';
  await tasks.save('task-z', { title: recurringTitle, dateKey: firstDay, weekdayMask: 127 }, true);
  await tasks.setCompleted('task-z', firstDay, true, true);
  await tasks.setCompleted('task-z', leapDay, true, true);
  await tasks.save('task-z', { title: recurringTitle, dateKey: firstDay, weekdayMask: 32 }, false);
  await tasks.save('task-a', { title: 'One-off', dateKey: firstDay, visibility: 'day' }, true);
  await tasks.setCompleted('task-a', nextDay, true);
  await appointments.save('event-x', { title: 'Last appointment', dateKey: leapDay, time: '00:05' }, true);

  assert.deepEqual(JSON.parse(await exportJson()), {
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
        { id: 'task-z', title: recurringTitle, date_key: firstDay, completed: 0, completed_on: null, visibility: 'always', weekday_mask: 32 },
        { id: 'task-a', title: 'One-off', date_key: firstDay, completed: 0, completed_on: nextDay, visibility: 'day', weekday_mask: 0 },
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
