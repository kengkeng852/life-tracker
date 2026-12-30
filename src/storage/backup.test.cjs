const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createAppointmentStorage } = require('./appointment-storage.ts');
const { createSyncBackupStore, exportBackup, restoreBackup, RestoreRequiresCleanInstallationError } = require('./backup.ts');
const { createCheckInStorage } = require('./checkInStorage.ts');
const { createMoneyStorage } = require('./money-storage.ts');
const { createNoteStorage } = require('./note-storage.ts');
const { createNutritionStorage } = require('./nutrition-storage.ts');
const { createReflectionStorage } = require('./reflection-storage.ts');
const { createTaskStorage } = require('./task-storage.ts');
const { createPrivateSync } = require('./private-sync.ts');
const { defaultTargets } = require('../features/nutrition/targets.ts');
const { catalogMeal, findThaiFoods } = require('../features/nutrition/thai-foods.ts');
const { localDateKey } = require('../dates/local-date.ts');
const { addEntry, parseEntry } = require('../../dashboard/lib/money-sync.ts');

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
  const notes = createNoteStorage(async () => plannerDb);
  const nutrition = createNutritionStorage(async () => plannerDb);
  const money = createMoneyStorage(async () => plannerDb);
  const reflections = createReflectionStorage(async () => plannerDb);
  function close() {
    for (const connection of connections.splice(0)) connection.close();
  }
  if (directory) directory.close.push(close);
  else t.after(close);
  return {
    habitsDb, plannerDb, habits, tasks, appointments, notes, nutrition, money, reflections, close,
    exportJson: () => exportBackup(habits, tasks, appointments, notes, nutrition, money, reflections),
    restoreJson: (json) => restoreBackup(json, habits, tasks, appointments, notes, nutrition, money, reflections),
    sync: createPrivateSync(createSyncBackupStore(habits, tasks, appointments, notes, nutrition, money, reflections)),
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

test('history benchmark exports two restorable version 9 backups without overwriting', async (t) => {
  const { path: outputDirectory } = fixtureDirectory(t);
  const script = require.resolve('../../tools/benchmark-history.cjs');
  const runExport = () => spawnSync(process.execPath, [script, '--export', outputDirectory], { encoding: 'utf8' });
  const exported = runExport();
  assert.ifError(exported.error);
  assert.equal(exported.status, 0, exported.stderr);

  const originalBackups = new Map();
  for (const [name, days] of [['one-week', 7], ['five-years', 1826]]) {
    const path = join(outputDirectory, `kengy-fictional-${name}.json`);
    const json = readFileSync(path, 'utf8');
    originalBackups.set(path, json);
    const backup = JSON.parse(json);
    assert.equal(backup.version, 9);
    assert.deepEqual(backup.reflections, []);
    assert.equal(backup.planner.appointments.length, days);
    assert.equal(backup.planner.tasks.length, days * 2);
    assert.equal(backup.notes.notes.length, days);
    assert.equal(backup.nutrition.logs.length, days);
    assert.equal(backup.money.entries.filter(({ kind }) => kind === 'expense').length, days);

    const target = fixture(t, fixtureDirectory(t));
    await target.restoreJson(json);
    assert.deepEqual(JSON.parse(await target.exportJson()), backup);
  }

  const repeated = runExport();
  assert.ifError(repeated.error);
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stderr, /EEXIST/);
  for (const [path, json] of originalBackups) assert.equal(readFileSync(path, 'utf8'), json);
});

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
const emptyQuantities = { settings: [], targets: [], entries: [] };
const emptyNutrition = {
  logs: [], favorites: [], ingredients: [], plans: [], targets: null,
  baseline: { defaults: defaultTargets, legacy: null }, dayModes: [],
};

const firstDay = '2027-12-31';
const nextDay = '2028-01-01';
const leapDay = '2028-02-29';
const recurringTitle = 'Read "chapter two" 📚';
const folder = { id: 'study\0folder', name: 'Café\0เรียน', name_key: 'café\0เรียน' };
const filedNote = { id: 'note-a\0filed', text: 'ความคิด\0still here\n📚', dateKey: firstDay, createdAt: 1830268800000, folderId: folder.id };
const unfiledNote = { id: 'note-z', text: 'One private thought', dateKey: nextDay, createdAt: 1830355200000, folderId: null };
const expense = { id: 'expense\0food', category: 'ร้าน\0Food', kind: 'expense', dateKey: firstDay, satang: 8705 };
const income = { id: 'income', category: 'Salary', kind: 'income', dateKey: nextDay, satang: 100075 };

function versionOneBackup(backup) {
  const { habits, planner } = JSON.parse(backup);
  return JSON.stringify({ version: 1, habits, planner });
}

async function populateFixture({ habits, tasks, appointments, notes, habitsDb, money }) {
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
  await notes.createFolder(folder.id, folder.name);
  await notes.create(filedNote);
  await notes.create(unfiledNote);
  await money.add(expense);
  await money.add(income);
}

test('exports all SQLite record types with IDs, local dates, history, and nulls', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  assert.deepEqual(JSON.parse(await source.exportJson()), {
    version: 9,
    habitQuantities: emptyQuantities,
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
    notes: {
      folders: [folder],
      notes: [
        { id: filedNote.id, text: filedNote.text, date_key: firstDay, created_at: filedNote.createdAt, folder_id: folder.id },
        { id: unfiledNote.id, text: unfiledNote.text, date_key: nextDay, created_at: unfiledNote.createdAt, folder_id: null },
      ],
    },
    nutrition: emptyNutrition,
    money: { entries: [expense, income].map(({ dateKey, ...entry }) => ({ ...entry, date_key: dateKey })), monthlyLimits: [] },
    reflections: [],
  });
});

test('initializes unused databases and exports arrays for empty tables', async (t) => {
  const { exportJson, habitsDb } = fixture(t);
  assert.deepEqual(JSON.parse(await exportJson()), {
    version: 9,
    habitQuantities: emptyQuantities,
    habits: { habits: seedHabits, schedules: seedSchedules, checkIns: [] },
    planner: { tasks: [], taskOccurrences: [], appointments: [] },
    notes: { folders: [], notes: [] },
    nutrition: emptyNutrition,
    money: { entries: [], monthlyLimits: [] },
    reflections: [],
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
  const source = fixture(t, fixtureDirectory(t));
  await populateFixture(source);
  for (const id of ['stretch', 'read']) {
    await source.habits.changeHabitLifecycle({ action: 'archive', id });
    await source.habits.changeHabitLifecycle({ action: 'delete', id, confirmedCheckIns: 0 });
  }
  await source.habits.saveHabit({ id: 'stretch', creating: true, label: 'Mobility', from: leapDay, weekdayMask: 127 });
  const ingredient = { name: 'Oats', referenceGrams: 100, nutrients: [380, 13, 68, 7] };
  const meal = { name: 'Training oats', nutrients: [190, 6.5, 34, 3.5], parts: [{ ...ingredient, grams: 50 }] };
  const targets = { rest: [1900, 115, 220, 60], weights: [2200, 145, 250, 70], cardio: [2100, 130, 245, 65] };
  await source.nutrition.saveIngredient('oats', ingredient);
  await source.nutrition.log('training-oats', nextDay, meal, true);
  await source.nutrition.savePlan('next-training', leapDay);
  await source.nutrition.saveTargets(targets);
  await source.nutrition.saveDayMode(firstDay, 'rest');
  await source.nutrition.saveDayMode(nextDay, 'weights');
  await source.nutrition.saveDayMode(leapDay, 'cardio');
  const backup = await source.exportJson();
  const directory = fixtureDirectory(t);
  const target = fixture(t, directory, { truncateTextBindings: true });
  assert.deepEqual((await target.habits.load()).habits.map(({ id }) => id), seedHabits.map(({ id }) => id));
  assert.deepEqual(await target.nutrition.readTargets(), defaultTargets);
  await target.restoreJson(backup);
  target.close();

  const reopened = fixture(t, directory);
  assert.equal(await reopened.exportJson(), backup);
  assert.deepEqual(await reopened.habits.load(), await source.habits.load());
  assert.deepEqual(await reopened.tasks.list(firstDay), await source.tasks.list(firstDay));
  assert.deepEqual(await reopened.tasks.list(leapDay), await source.tasks.list(leapDay));
  assert.deepEqual(await reopened.appointments.list(leapDay), await source.appointments.list(leapDay));
  assert.deepEqual(await reopened.notes.list(), [unfiledNote, filedNote]);
  assert.deepEqual(await reopened.notes.listFolders(), [{ id: folder.id, name: folder.name }]);
  assert.deepEqual(await reopened.habits.completedLifting(nextDay, leapDay), new Set([nextDay]));
  assert.deepEqual(await reopened.nutrition.listMeals(nextDay), [{ id: 'training-oats', ...meal }]);
  assert.deepEqual(await reopened.nutrition.listFavorites(), [{ id: 'training-oats', ...meal }]);
  assert.deepEqual(await reopened.nutrition.listIngredients(), [{ id: 'oats', ...ingredient }]);
  assert.deepEqual((await reopened.nutrition.listPlans(leapDay)).map((plan) => ({ ...plan })), [{ id: 'next-training', dateKey: leapDay }]);
  assert.deepEqual(await reopened.nutrition.readTargets(), targets);
  assert.deepEqual((await reopened.nutrition.readPlanning(firstDay)).day, { mode: 'rest', target: targets.rest });
  assert.deepEqual((await reopened.nutrition.readPlanning(nextDay)).day, { mode: 'weights', target: targets.weights });
  assert.deepEqual((await reopened.nutrition.readPlanning(leapDay)).day, { mode: 'cardio', target: targets.cardio });
  assert.deepEqual(await reopened.money.list(firstDay, nextDay), [income, expense]);
  await reopened.notes.update(filedNote.id, filedNote.text, null);
  assert.deepEqual(await reopened.notes.list(), [unfiledNote, { ...filedNote, folderId: null }]);
});

test('restores quantity settings, target history and exact undo state, and counts quantity dates for deletion', async (t) => {
  const source = fixture(t);
  const id = 'quantity';
  const draft = { id, label: 'Walk distance', weekdayMask: 127, quantity: { unit: 'km', increment: 1250, target: 2500 } };
  await source.habits.saveHabit({ ...draft, creating: true, from: firstDay });
  await source.habits.saveQuantity({
    dateKey: firstDay, habitId: id, expectedRevision: null,
    entry: { amount: 1250, previousAmount: 0, revision: 'q-add1' },
  });
  await source.habits.saveQuantity({
    dateKey: firstDay, habitId: id, expectedRevision: 'q-add1',
    entry: { amount: 2500, previousAmount: 1250, revision: 'q-add2' },
  });
  await source.habits.saveHabit({ ...draft, quantity: { ...draft.quantity, increment: 750, target: 3500 }, creating: false, from: nextDay });
  await source.habits.changeHabitLifecycle({ action: 'archive', id });
  const json = await source.exportJson();
  assert.deepEqual(JSON.parse(json).habitQuantities, {
    settings: [{ habit_id: id, unit: 'km', increment: 750 }],
    targets: [
      { habit_id: id, effective_from: firstDay, target: 2500 },
      { habit_id: id, effective_from: nextDay, target: 3500 },
    ],
    entries: [{ habit_id: id, date_key: firstDay, amount: 2500, previous_amount: 1250, revision: 'q-add2' }],
  });
  const directory = fixtureDirectory(t);
  const target = fixture(t, directory);
  const invalid = JSON.parse(json);
  invalid.habitQuantities.targets.pop();
  await assert.rejects(target.restoreJson(JSON.stringify(invalid)), /quantity habit missing target/);
  await target.restoreJson(json);
  target.close();
  const reopened = fixture(t, directory);
  assert.equal(await reopened.exportJson(), json);
  assert.deepEqual(await reopened.habits.load(), await source.habits.load());
  const staleDelete = await reopened.habits.changeHabitLifecycle({ action: 'delete', id, confirmedCheckIns: 0 });
  assert.match(staleDelete.error, /Review the new count/);
  assert.equal((await reopened.habits.changeHabitLifecycle({ action: 'delete', id, confirmedCheckIns: 1 })).error, undefined);
  assert.deepEqual(JSON.parse(await reopened.exportJson()).habitQuantities, emptyQuantities);
});

test('restores USDA provenance on edited meals and their independent favorites', async (t) => {
  const source = fixture(t, fixtureDirectory(t));
  const [food] = findThaiFoods('nam pla');
  const original = catalogMeal(food, 16);
  await source.nutrition.log('sourced-food', firstDay, original, true);
  const edited = { ...original, name: 'Fish sauce for dinner', source: { ...original.source, edited: true } };
  const [captured] = await source.nutrition.listMeals(firstDay);
  await source.nutrition.updateLog('sourced-food', firstDay, edited, captured);
  const json = await source.exportJson();
  const directory = fixtureDirectory(t);
  const target = fixture(t, directory);
  for (const invalidSource of [null, { ...original.source, grams: 0 }, { ...original.source, edited: 'yes' }]) {
    const invalid = JSON.parse(json);
    invalid.nutrition.logs[0].meal.source = invalidSource;
    await assert.rejects(target.restoreJson(JSON.stringify(invalid)), /meal log/);
  }
  await target.restoreJson(json);
  target.close();
  const reopened = fixture(t, directory);
  assert.deepEqual(await reopened.nutrition.listMeals(firstDay), [{ id: 'sourced-food', ...edited }]);
  assert.deepEqual(await reopened.nutrition.listFavorites(), [{ id: 'sourced-food', ...original }]);
  assert.equal(await reopened.exportJson(), json);
});

test('restores a version 1 backup without Notes into a clean installation', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  const legacy = versionOneBackup(await source.exportJson());
  const target = fixture(t, fixtureDirectory(t));
  await target.restoreJson(legacy);
  const exported = await target.exportJson();
  assert.equal(versionOneBackup(exported), legacy);
  assert.equal(JSON.parse(exported).version, 9);
  assert.deepEqual(JSON.parse(exported).notes, { folders: [], notes: [] });
});

test('restores versions 2 to 5 with frozen legacy targets and their original sections', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  const ingredient = { name: 'Berry\0mix', referenceGrams: 100, nutrients: [32, 0.7, 7.7, 0.3] };
  const meal = { name: 'Smoothie', nutrients: [16, 0.35, 3.85, 0.15], parts: [{ ...ingredient, grams: 50 }] };
  const targets = { rest: [1900, 110, 210, 60], workout: [2250, 140, 260, 70] };
  const migratedTargets = { rest: targets.rest, weights: targets.workout, cardio: defaultTargets.cardio };
  const historicalLift = '2020-01-01';
  await source.habits.save({ dateKey: historicalLift, habitId: 'lifting', done: true });
  await source.nutrition.saveIngredient('ingredient', ingredient);
  await source.nutrition.log('meal', firstDay, meal, true);
  await source.nutrition.log('repeat', nextDay, meal, false);
  await source.nutrition.savePlan('plan', nextDay);
  const json = await source.exportJson();
  const { habitQuantities, nutrition, money, reflections, ...old } = JSON.parse(json);
  assert.deepEqual(reflections, []);
  const legacyNutrition = { logs: nutrition.logs, favorites: nutrition.favorites, ingredients: nutrition.ingredients, plans: nutrition.plans, targets };
  assert.deepEqual(nutrition.logs[0].meal, meal);
  const legacy = JSON.stringify({ ...old, version: 2 });
  const legacyTarget = fixture(t, fixtureDirectory(t));
  await legacyTarget.restoreJson(legacy);
  assert.deepEqual(await legacyTarget.nutrition.listMeals(firstDay), []);
  assert.deepEqual(JSON.parse(await legacyTarget.exportJson()).notes, old.notes);
  assert.equal(money.entries.length, 2);

  const directory = fixtureDirectory(t);
  const target = fixture(t, directory, { truncateTextBindings: true });
  await target.restoreJson(JSON.stringify({ ...old, nutrition: legacyNutrition, version: 3 }));
  target.close();
  const reopened = fixture(t, directory);
  const restoredThree = JSON.parse(await reopened.exportJson());
  assert.deepEqual(restoredThree.money, { entries: [], monthlyLimits: [] });
  assert.deepEqual(restoredThree.habitQuantities, emptyQuantities);
  assert.deepEqual(restoredThree.nutrition.targets, migratedTargets);
  assert.equal(restoredThree.version, 9);
  for (const version of [4, 5]) {
    const target = fixture(t, fixtureDirectory(t));
    await target.restoreJson(JSON.stringify({ ...old, nutrition: legacyNutrition, money: { entries: money.entries }, version, ...(version === 5 ? { habitQuantities } : {}) }));
    const restored = JSON.parse(await target.exportJson());
    assert.deepEqual(restored, { ...restoredThree, money });
    assert.deepEqual((await target.nutrition.readPlanning(historicalLift)).day, { mode: 'weights', target: targets.workout });
    assert.deepEqual((await target.nutrition.readPlanning(localDateKey(new Date()))).day, { mode: 'rest', target: targets.rest });
    await target.habits.save({ dateKey: historicalLift, habitId: 'lifting', done: false });
    await target.nutrition.saveTargets(defaultTargets);
    assert.deepEqual((await target.nutrition.readPlanning(historicalLift)).day, { mode: 'weights', target: targets.workout });
    if (version === 5) {
      const migrated = fixture(t, fixtureDirectory(t));
      await migrated.restoreJson(await target.exportJson());
      assert.deepEqual((await migrated.nutrition.readPlanning(historicalLift)).day, { mode: 'weights', target: targets.workout });
      assert.equal((await migrated.habits.completedLifting(historicalLift)).size, 0);
    }
  }
  assert.deepEqual(await reopened.nutrition.listIngredients(), [{ id: 'ingredient', ...ingredient }]);
  assert.deepEqual(await reopened.nutrition.listFavorites(), [{ id: 'meal', ...meal }]);
  assert.deepEqual(await reopened.nutrition.listMeals(nextDay), [{ id: 'repeat', ...meal }]);
  await assert.rejects(reopened.restoreJson(legacy), RestoreRequiresCleanInstallationError);

  const occupied = fixture(t, fixtureDirectory(t));
  await occupied.nutrition.savePlan('existing-plan', firstDay);
  await assert.rejects(occupied.restoreJson(legacy), RestoreRequiresCleanInstallationError);
  assert.equal((await occupied.nutrition.listPlans(firstDay))[0].id, 'existing-plan');
});
test('restores stored calendar dates across time zones on an unopened installation', async (t) => {
  const source = fixture(t);
  await source.exportJson();
  // This date exists in the calendar but did not occur locally in Pacific/Apia.
  source.plannerDb.db.exec("INSERT INTO planner_appointments (id, title, date_key, time) VALUES ('old', 'Past event', '2011-12-30', '14:00')");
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
  const notes = createNoteStorage(unopened);
  const nutrition = createNutritionStorage(unopened);
  const money = createMoneyStorage(unopened);
  const reflections = createReflectionStorage(unopened);
  const restore = (json) => restoreBackup(json, habits, tasks, appointments, notes, nutrition, money, reflections);

  await assert.rejects(restore('{'), /invalid backup/i);
  for (const mutate of [
    (data) => { data.version = 999; },
    (data) => { data.version = 1; },
    (data) => { data.version = 3; },
    (data) => { data.version = 8; },
    (data) => { delete data.reflections; },
    (data) => { data.reflections = [{ date_key: '2027-02-29', mood: 'low', text: null }]; },
    (data) => { data.reflections = [{ date_key: firstDay, mood: 'toString', text: null }]; },
    (data) => { data.reflections = [{ date_key: firstDay, mood: 'low' }]; },
    (data) => { data.reflections = [{ date_key: firstDay, mood: 'low', text: '  ' }]; },
    (data) => { data.reflections = [{ date_key: firstDay, mood: 'low', text: 'x'.repeat(501) }]; },
    (data) => { data.reflections = [1, 2].map(() => ({ date_key: firstDay, mood: 'low', text: null })); },
    (data) => { delete data.notes; },
    (data) => { delete data.notes.notes; },
    (data) => { delete data.notes.folders; },
    (data) => { delete data.nutrition; },
    (data) => { data.nutrition.logs = [{ id: 'bad', date_key: firstDay, meal: { name: 'Lunch', nutrients: [10, 0, -1, 0] } }]; },
    (data) => { data.nutrition.plans = [{ id: 'a', date_key: firstDay }, { id: 'b', date_key: firstDay }]; },
    (data) => { data.nutrition.targets = { rest: [0, 0, 0, 0], workout: [1, 1, 1, 1] }; },
    (data) => { delete data.nutrition.baseline; },
    (data) => { data.nutrition.baseline.legacy = { before: firstDay, targets: { rest: [1, 1, 1, 1], workout: [2, 2, 2, 2] }, lifted: [firstDay] }; },
    (data) => { data.nutrition.dayModes = [{ date_key: firstDay, mode: 'workout' }]; },
    (data) => { data.nutrition.dayModes = [{ date_key: firstDay, mode: 'rest' }, { date_key: firstDay, mode: 'weights' }]; },
    (data) => { delete data.money; },
    (data) => { delete data.money.entries; },
    (data) => { data.money.entries[0].id = ' '; },
    (data) => { data.money.entries[0].date_key = '2027-02-29'; },
    (data) => { data.money.entries[0].satang = 8705.5; },
    (data) => { data.money.entries[0].satang = 100_000_000_000; },
    (data) => { data.money.entries[0].kind = 'transfer'; },
    (data) => { data.money.entries[0].category = ' Food '; },
    (data) => { data.money.entries[0].name = ' Formatted improperly '; },
    (data) => { data.money.entries[1].name = 'Income did not support names'; },
    (data) => { data.money.entries.push(data.money.entries[0]); },
    (data) => { delete data.money.monthlyLimits; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-00', satang: 10000 }]; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-01-01', satang: 10000 }]; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-01', satang: 0 }]; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-01', satang: 98.5 }]; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-01', satang: 100000000000 }]; },
    (data) => { data.money.monthlyLimits = [{ month_key: '2027-01', satang: 100 }, { month_key: '2027-01', satang: 200 }]; },
    (data) => { data.notes.notes[0].folder_id = 'missing'; },
    (data) => { data.notes.notes[0].date_key = '2027-02-29'; },
    (data) => { data.notes.notes[0].created_at = '1'; },
    (data) => { data.notes.notes[0].created_at = 1e20; },
    (data) => { data.notes.notes[0].text = '   '; },
    (data) => { data.notes.notes.push(data.notes.notes[0]); },
    (data) => { data.notes.folders.push(data.notes.folders[0]); },
    (data) => { data.notes.folders.push({ ...data.notes.folders[0], id: 'also-here' }); },
    (data) => { data.notes.folders[0].name_key = 'unrelated'; },
    (data) => { Object.assign(data.notes.folders[0], { name: 'Unfiled', name_key: 'unfiled' }); },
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

test('protects an installation containing only a note or a folder from current and legacy backups', async (t) => {
  const source = fixture(t);
  const backup = await source.exportJson();
  for (const json of [backup, versionOneBackup(backup)]) {
    for (const populate of [
      (notes) => notes.create(unfiledNote),
      (notes) => notes.createFolder(folder.id, folder.name),
    ]) {
      const target = fixture(t, fixtureDirectory(t));
      await populate(target.notes);
      const before = await target.exportJson();
      await assert.rejects(target.restoreJson(json), /clean installation/i);
      assert.equal(await target.exportJson(), before);
    }
  }
});

test('protects Money-only installations from current and legacy backups', async (t) => {
  const source = fixture(t);
  const current = await source.exportJson();
  const { money, habitQuantities, reflections, nutrition: { baseline, dayModes, ...nutrition }, ...legacy } = JSON.parse(current);
  assert.deepEqual(money.entries, []);
  assert.deepEqual(habitQuantities, emptyQuantities);
  assert.deepEqual(reflections, []);
  const target = fixture(t, fixtureDirectory(t), { truncateTextBindings: true });
  await target.money.add(expense);
  assert.deepEqual(baseline, emptyNutrition.baseline);
  assert.deepEqual(dayModes, []);
  for (const json of [current, JSON.stringify({ ...legacy, nutrition, version: 3 })]) {
    await assert.rejects(target.restoreJson(json), RestoreRequiresCleanInstallationError);
    assert.deepEqual(await target.money.list(firstDay), [expense]);
  }
});

test('round-trips monthly limits and restores version 6 without a limit', async (t) => {
  const source = fixture(t, fixtureDirectory(t));
  const month = firstDay.slice(0, 7);
  await source.money.add(expense);
  await source.money.setMonthlyLimit(month, 12345);
  await source.money.setMonthlyLimit('2099-12', 25000);
  const json = await source.exportJson();
  const { reflections, ...current } = JSON.parse(json);
  assert.equal(current.version, 9);
  assert.deepEqual(reflections, []);
  assert.deepEqual(current.money.monthlyLimits, [{ month_key: month, satang: 12345 }, { month_key: '2099-12', satang: 25000 }]);

  const directory = fixtureDirectory(t);
  const target = fixture(t, directory);
  await target.restoreJson(json);
  target.close();
  const reopened = fixture(t, directory);
  assert.deepEqual(await reopened.money.readMonthlyBudget(month), { limit: 12345, spent: expense.satang });
  assert.equal(await reopened.exportJson(), json);

  const legacy = JSON.stringify({ ...current, version: 6, money: { entries: current.money.entries } });
  const oldTarget = fixture(t, fixtureDirectory(t));
  await oldTarget.restoreJson(legacy);
  assert.deepEqual(await oldTarget.money.readMonthlyBudget(month), { limit: null, spent: expense.satang });
  assert.deepEqual(await oldTarget.money.list(firstDay), [expense]);
  const versionSeven = fixture(t, fixtureDirectory(t));
  await versionSeven.restoreJson(JSON.stringify({ ...current, version: 7 }));
  assert.deepEqual(await versionSeven.money.readMonthlyBudget(month), { limit: 12345, spent: expense.satang });
});

test('restores imported expense names and their duplicate safeguards', async (t) => {
  const source = fixture(t, fixtureDirectory(t));
  const slip = { ...expense, id: `slip:${'a'.repeat(64)}`, name: 'อาหาร\0กลางวัน' };
  await source.money.addSlipExpenses([slip]);
  const exported = await source.exportJson();
  const target = fixture(t, fixtureDirectory(t), { truncateTextBindings: true });
  await target.restoreJson(exported);
  assert.deepEqual(await target.money.list(firstDay), [slip]);
  assert.deepEqual(await target.money.existingSlipIds([slip.id]), new Set([slip.id]));
  assert.equal(await target.money.addSlipExpenses([{ ...slip, satang: 1 }]), 0);
  assert.equal(await target.exportJson(), exported);
});

test('refuses current and legacy backups when a monthly limit is the only saved record', async (t) => {
  const source = fixture(t);
  const current = await source.exportJson();
  const initial = fixture(t, fixtureDirectory(t));
  const month = firstDay.slice(0, 7);
  await initial.money.setMonthlyLimit(month, 12345);
  const populated = await initial.exportJson();
  const { entries } = JSON.parse(populated).money;
  assert.deepEqual(entries, []);
  const { habits, planner } = JSON.parse(current);
  for (const json of [current, JSON.stringify({ version: 1, habits, planner })]) {
    await assert.rejects(initial.restoreJson(json), RestoreRequiresCleanInstallationError);
    assert.equal(await initial.exportJson(), populated);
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
    ({ nutrition }) => nutrition.saveDayMode(firstDay, 'rest'),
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

test('rolls back both databases when a Planner, Notes, Money, or Reflection write fails and allows retry', async (t) => {
  const source = fixture(t);
  await populateFixture(source);
  await source.money.setMonthlyLimit(firstDay.slice(0, 7), 12345);
  await source.reflections.saveMood(firstDay, 'good');
  await source.reflections.saveText(firstDay, 'A quiet evening');
  await source.habits.saveHabit({
    id: 'quantity', label: 'Practice', weekdayMask: 127, creating: true, from: firstDay,
    quantity: { unit: 'hr', increment: 125, target: 500 },
  });
  await source.habits.saveQuantity({
    dateKey: firstDay, habitId: 'quantity', expectedRevision: null,
    entry: { amount: 125, previousAmount: 0, revision: 'q-add' },
  });
  const backup = await source.exportJson();
  for (const table of ['planner_appointments', 'notes', 'daily_reflections', 'money_entries', 'money_monthly_limits']) {
    const target = fixture(t, fixtureDirectory(t));
    const before = await target.exportJson();
    target.plannerDb.db.exec(`
      CREATE TRIGGER fail_restore BEFORE INSERT ON ${table}
      BEGIN SELECT raise(ABORT, 'fixture restore failed'); END;
    `);
    await assert.rejects(target.restoreJson(backup), /fixture restore failed/);
    assert.equal(await target.exportJson(), before);
    target.plannerDb.db.exec('DROP TRIGGER fail_restore');
    await target.restoreJson(backup);
    assert.equal(await target.exportJson(), backup);
  }
});

test('refuses to restore when Notes, Money or Reflection use a separate file from Planner', async (t) => {
  const source = fixture(t);
  const target = fixture(t, fixtureDirectory(t));
  const unrelated = fixture(t, fixtureDirectory(t));
  const json = await source.exportJson();
  await assert.rejects(restoreBackup(json, target.habits, target.tasks, target.appointments, unrelated.notes, target.nutrition,
    target.money, target.reflections), /share a database/i);
  await assert.rejects(restoreBackup(json, target.habits, target.tasks, target.appointments, target.notes, target.nutrition,
    unrelated.money, target.reflections), /Money and Planner must share a database/i);
  await assert.rejects(restoreBackup(json, target.habits, target.tasks, target.appointments, target.notes, target.nutrition,
    target.money, unrelated.reflections), /Reflection and Planner must share a database/i);
  assert.equal(await target.exportJson(), json);
});

test('round-trips mood-only and text reflections with current backups and reads version 8 without reflections', async (t) => {
  const source = fixture(t, fixtureDirectory(t), { truncateTextBindings: true });
  const text = 'วันนี้ดี\0Keep the rest\n🍵';
  await source.reflections.saveMood(firstDay, 'very-low');
  await source.reflections.saveMood(leapDay, 'okay');
  await source.reflections.saveText(leapDay, text);
  await source.notes.create(unfiledNote);
  const backup = await source.exportJson();
  const { reflections, ...legacy } = JSON.parse(backup);
  assert.deepEqual(reflections, [
    { date_key: firstDay, mood: 'very-low', text: null },
    { date_key: leapDay, mood: 'okay', text },
  ]);

  const directory = fixtureDirectory(t);
  const target = fixture(t, directory, { truncateTextBindings: true });
  await target.restoreJson(backup);
  target.close();
  const reopened = fixture(t, directory, { truncateTextBindings: true });
  assert.equal(await reopened.exportJson(), backup);
  assert.deepEqual(await reopened.reflections.read(leapDay), { mood: 'okay', text });
  assert.deepEqual(await reopened.notes.list(), [unfiledNote]);

  const olderBackup = JSON.stringify({ ...legacy, version: 8 });
  const legacyTarget = fixture(t, fixtureDirectory(t));
  await legacyTarget.restoreJson(olderBackup);
  assert.deepEqual(JSON.parse(await legacyTarget.exportJson()).reflections, []);
  assert.deepEqual(await legacyTarget.notes.list(), [unfiledNote]);

  const occupied = fixture(t, fixtureDirectory(t));
  await occupied.reflections.saveMood(nextDay, 'great');
  for (const json of [backup, olderBackup, versionOneBackup(backup)]) {
    await assert.rejects(occupied.restoreJson(json), RestoreRequiresCleanInstallationError);
    assert.deepEqual(await occupied.reflections.read(nextDay), { mood: 'great', text: null });
    assert.equal(await occupied.reflections.read(firstDay), null);
    assert.deepEqual(await occupied.notes.list(), []);
  }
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

function mockSyncRemote() {
  const sections = new Map();
  const operations = new Map();
  return {
    endpoint: 'https://sync.example.invalid',
    owner: 'fictional-owner',
    pushCount: 0,
    pullCount: 0,
    sections,
    operations,
    async pull(known) {
      this.pullCount++;
      return [...sections].filter(([section, version]) => version.revision > (known[section] ?? 0))
        .map(([section, version]) => ({ section, ...version }));
    },
    async push(section, operation) {
      this.pushCount++;
      const previous = operations.get(operation.id);
      if (previous) {
        assert.deepEqual(previous.operation, operation);
        assert.equal(previous.section, section);
        return previous.revision;
      }
      if ((sections.get(section)?.revision ?? 0) !== operation.baseRevision) return 0;
      const revision = operation.baseRevision + 1;
      sections.set(section, { revision, payload: operation.payload });
      operations.set(operation.id, { section, operation, revision });
      return revision;
    },
  };
}

test('an exact dashboard Money entry syncs into mobile storage and survives a backup restore', async (t) => {
  const device = fixture(t, fixtureDirectory(t));
  const restored = fixture(t, fixtureDirectory(t));
  const remote = mockSyncRemote();
  const desktopDraft = parseEntry({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    date: '2026-12-29', kind: 'expense', category: 'Food', amount: '13.07', name: 'Sample lunch',
  });

  await device.money.setMonthlyLimit('2026-12', 250_001);
  await device.sync.setEnabled(remote, true);
  await device.sync.sync(remote, () => {});
  await addEntry({
    read: async () => remote.sections.get('money') ?? null,
    receipt: async (id) => remote.operations.get(id)?.revision ?? null,
    push: (baseRevision, id, payload) => remote.push('money', { baseRevision, id, payload }),
  }, desktopDraft);
  await device.sync.sync(remote, (areas) => assert.deepEqual(areas, ['money']));

  assert.deepEqual(await device.money.list('2026-12-29'), [desktopDraft]);
  await restored.restoreJson(await device.exportJson());
  assert.deepEqual(await restored.money.list('2026-12-29'), [desktopDraft]);
  assert.deepEqual(await restored.money.readMonthlyBudget('2026-12'), { limit: 250_001, spent: 1307 });
});

test('optional appointment ends survive backup and gated Planner sync alongside start-only events', async (t) => {
  const source = fixture(t, fixtureDirectory(t));
  const synced = fixture(t, fixtureDirectory(t));
  const restored = fixture(t, fixtureDirectory(t));
  const remote = mockSyncRemote();
  const timed = { title: 'Dental checkup', dateKey: firstDay, time: '10:30', endTime: '11:00' };
  const legacy = { title: 'Book pickup', dateKey: firstDay, time: '16:00' };
  await source.appointments.save('timed', timed, true);
  await source.appointments.save('legacy', legacy, true);
  const json = await source.exportJson();
  assert.equal(JSON.parse(json).version, 10);
  assert.deepEqual(JSON.parse(json).planner.appointments, [
    { id: 'legacy', title: legacy.title, date_key: firstDay, time: legacy.time },
    { id: 'timed', title: timed.title, date_key: firstDay, time: timed.time, end_time: timed.endTime },
  ]);
  for (const end of [null, '10:00', '25:00', 1100]) {
    const bad = JSON.parse(json);
    bad.planner.appointments[1].end_time = end;
    await assert.rejects(restored.restoreJson(JSON.stringify(bad)), /appointment/);
  }
  const wronglyVersioned = { ...JSON.parse(json), version: 9 };
  await assert.rejects(restored.restoreJson(JSON.stringify(wronglyVersioned)), /appointment/);
  await restored.restoreJson(json);
  assert.deepEqual(await restored.appointments.list(firstDay), [{ id: 'timed', ...timed }, { id: 'legacy', ...legacy }]);

  await assert.rejects(source.sync.sync(remote, () => {}), /enabled connection/);
  await source.sync.setEnabled(remote, true);
  await source.sync.sync(remote, () => {});
  const plannerPayload = JSON.parse(remote.sections.get('planner').payload);
  assert.deepEqual(plannerPayload.appointments, { version: 1, rows: JSON.parse(json).planner.appointments });
  await synced.sync.setEnabled(remote, true);
  await synced.sync.sync(remote, (areas) => assert.deepEqual(areas, ['planner']));
  assert.equal(await synced.exportJson(), json);

  await source.reflections.saveMood(firstDay, 'good');
  await source.sync.sync(remote, () => {});
  await synced.sync.sync(remote, (areas) => assert.deepEqual(areas, ['reflections']));
  assert.equal((await synced.appointments.list(firstDay))[0].endTime, '11:00');
  assert.equal(remote.sections.get('planner').revision, 1);

  await source.appointments.save('timed', { ...timed, endTime: '' }, false);
  await source.sync.sync(remote, () => {});
  assert.equal(JSON.parse(await source.exportJson()).version, 9);
  assert.equal(remote.sections.get('planner').payload, JSON.stringify({
    tasks: [], taskOccurrences: [], appointments: [
      { id: 'legacy', title: legacy.title, date_key: firstDay, time: legacy.time },
      { id: 'timed', title: timed.title, date_key: firstDay, time: timed.time },
    ],
  }));
  await synced.sync.sync(remote, (areas) => assert.deepEqual(areas, ['planner']));
  assert.equal((await synced.appointments.list(firstDay))[0].endTime, undefined);
});

test('private sync starts disabled, retains an uncertain upload across reopen, and syncs only changed sections', async (t) => {
  const directory = fixtureDirectory(t);
  const source = fixture(t, directory);
  const remote = mockSyncRemote();
  const changed = () => assert.fail('A local upload must not replace device data.');
  await populateFixture(source);
  await assert.rejects(source.sync.sync(remote, changed), { name: 'Error', message: /enabled connection/ });
  assert.equal(remote.pullCount, 0);
  assert.equal(remote.pushCount, 0);
  await source.sync.setEnabled(remote, true);
  assert.equal(remote.pushCount, 0);

  const push = remote.push;
  let lostAcknowledgement;
  remote.push = async function (section, operation) {
    const revision = await push.call(this, section, operation);
    if (section === 'notes' && !lostAcknowledgement) {
      lostAcknowledgement = operation.id;
      throw new Error('Lost acknowledgement');
    }
    return revision;
  };
  await assert.rejects(source.sync.sync(remote, changed), /Lost acknowledgement/);
  assert.equal(remote.sections.get('notes').revision, 1);
  source.close();

  const reopened = fixture(t, directory);
  await assert.rejects(reopened.sync.sync({ ...remote, owner: 'another-owner' }, changed), /original owner/);
  await reopened.notes.create({ ...unfiledNote, id: 'note-later' });
  await reopened.sync.sync(remote, changed);
  assert.equal(remote.sections.get('notes').revision, 2);
  const pushCount = remote.pushCount;
  await reopened.sync.sync(remote, changed);
  assert.equal(remote.pushCount, pushCount);

  const target = fixture(t, fixtureDirectory(t));
  await target.sync.setEnabled(remote, true);
  let applied = 0;
  await target.sync.sync(remote, () => applied++);
  assert.equal(applied, 1);
  assert.equal(await target.exportJson(), await reopened.exportJson());
  await assert.rejects(target.restoreJson(await reopened.exportJson()), RestoreRequiresCleanInstallationError);
});

test('cloud changes made during a pull preserve the concurrent device edit and require an explicit choice', async (t) => {
  const remote = mockSyncRemote();
  const first = fixture(t, fixtureDirectory(t));
  const second = fixture(t, fixtureDirectory(t));
  const applied = () => {};
  await first.sync.setEnabled(remote, true);
  await second.sync.setEnabled(remote, true);
  await first.reflections.saveMood(firstDay, 'good');
  await first.sync.sync(remote, applied);
  await second.sync.sync(remote, applied);
  await first.reflections.remove(firstDay);
  await first.sync.sync(remote, applied);

  const pull = remote.pull;
  remote.pull = async function (known) {
    remote.pull = pull;
    const updates = await pull.call(this, known);
    await second.reflections.saveText(firstDay, 'Device edit during pull');
    return updates;
  };
  await second.sync.sync(remote, () => assert.fail('The editing device must retain its change.'));
  const [conflict] = (await second.sync.status()).conflicts;
  assert.equal(conflict.section, 'reflections');
  assert.equal(conflict.cloud.payload, '[]');
  assert.match(conflict.device, /Device edit during pull/);
  await second.reflections.saveText(firstDay, 'Newer device edit');
  await assert.rejects(second.sync.resolve(remote, conflict, 'cloud', applied), /versions changed/);
  const [latest] = (await second.sync.status()).conflicts;
  await second.sync.resolve(remote, latest, 'cloud', applied);
  assert.deepEqual(JSON.parse(await second.exportJson()).reflections, []);
  assert.deepEqual((await second.sync.status()).conflicts, []);
});

test('an open editor can defer a cloud replacement during sync or confirmed conflict resolution', async (t) => {
  const remote = mockSyncRemote();
  const source = fixture(t, fixtureDirectory(t));
  const target = fixture(t, fixtureDirectory(t));
  const applied = [];
  const onApplied = (sections) => applied.push(sections);
  const protectDraft = (sections) => {
    assert.deepEqual(sections, ['reflections']);
    throw new Error('Finish editing first.');
  };
  await source.sync.setEnabled(remote, true);
  await source.reflections.saveMood(firstDay, 'good');
  await source.sync.sync(remote, () => {});
  await target.sync.setEnabled(remote, true);

  const before = await target.exportJson();
  await assert.rejects(target.sync.sync(remote, onApplied, protectDraft), /Finish editing first/);
  assert.equal(await target.exportJson(), before);
  assert.deepEqual(applied, []);
  await target.sync.sync(remote, onApplied);
  assert.deepEqual(applied, [['reflections']]);
  assert.deepEqual(await target.reflections.read(firstDay), { mood: 'good', text: null });

  await source.reflections.remove(firstDay);
  await source.sync.sync(remote, () => {});
  await target.reflections.saveText(firstDay, 'Kept on this device');
  await target.sync.sync(remote, onApplied);
  const { conflicts: [conflict] } = await target.sync.status();
  await assert.rejects(target.sync.resolve(remote, conflict, 'cloud', onApplied, protectDraft), /Finish editing first/);
  assert.deepEqual((await target.sync.status()).conflicts, [conflict]);
  assert.deepEqual(await target.reflections.read(firstDay), { mood: 'good', text: 'Kept on this device' });
  assert.deepEqual(applied, [['reflections']]);
  await target.sync.resolve(remote, conflict, 'cloud', onApplied);
  assert.equal(await target.reflections.read(firstDay), null);
  assert.deepEqual(applied, [['reflections'], ['reflections']]);
});

test('a rejected cloud write pulls the winning revision and a kept device version stays queued while paused', async (t) => {
  const remote = mockSyncRemote();
  const source = fixture(t, fixtureDirectory(t));
  const peer = fixture(t, fixtureDirectory(t));
  const applied = () => {};
  await source.sync.setEnabled(remote, true);
  await peer.sync.setEnabled(remote, true);
  await source.reflections.saveMood(firstDay, 'good');
  await source.sync.sync(remote, applied);
  await peer.sync.sync(remote, applied);
  await source.reflections.saveMood(firstDay, 'low');
  await peer.reflections.saveMood(firstDay, 'great');

  const push = remote.push;
  remote.push = async function (section, operation) {
    remote.push = push;
    await peer.sync.sync(remote, applied);
    return push.call(this, section, operation);
  };
  await source.sync.sync(remote, applied);
  const [conflict] = (await source.sync.status()).conflicts;
  assert.match(conflict.cloud.payload, /great/);
  assert.match(conflict.device, /low/);
  await source.sync.resolve(remote, conflict, 'device', applied);
  await source.sync.setEnabled(remote, false);
  await assert.rejects(source.sync.sync(remote, applied), /enabled connection/);
  assert.match(remote.sections.get('reflections').payload, /great/);
  await source.sync.setEnabled(remote, true);
  await source.sync.sync(remote, applied);
  assert.match(remote.sections.get('reflections').payload, /low/);
  assert.equal(remote.sections.get('reflections').revision, 3);
});
