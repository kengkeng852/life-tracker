const { strict: assert } = require('node:assert');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createCheckInStorage } = require('../../storage/checkInStorage.ts');
const { createCheckInSession } = require('./checkInSession.ts');
const { activeHabitsForWeek, checkInStatus, countHabitCheckIns, localDateKey, presetHabits: habits, summarizeHabitWeek, weekFor } = require('./checkIns.ts');
const { parseQuantityAmount } = require('./quantity.ts');
const { hasLifted, liftingWeek, weeklyLiftingGoal } = require('./lifting.ts');

const [stretch, meditate] = habits;
const yesterday = new Date(2026, 11, 31, 23, 45);
const today = new Date(2027, 0, 1, 0, 15);

function databaseFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-check-ins-'));
  const path = join(directory, 'test.db');
  let database;
  t.after(() => {
    database?.close();
    unlinkSync(path);
    rmdirSync(directory);
  });
  return () => {
    database?.close();
    const connection = new DatabaseSync(path);
    database = connection;
    return {
      execAsync: async (sql) => connection.exec(sql),
      getAllAsync: async (sql, ...params) => connection.prepare(sql).all(...params),
      runAsync: async (sql, ...params) => connection.prepare(sql).run(...params),
      async withTransactionAsync(work) {
        connection.exec('BEGIN');
        try {
          await work();
          connection.exec('COMMIT');
        } catch (error) {
          connection.exec('ROLLBACK');
          throw error;
        }
      },
    };
  };
}

async function reopen(openDatabase) {
  const storage = createCheckInStorage(async () => openDatabase());
  const session = createCheckInSession(storage);
  await session.load();
  assert.equal(session.getSnapshot().phase, 'ready');
  return session;
}

test('quantity progress preserves exact undo and date-effective targets across reopening', async (t) => {
  const openDatabase = databaseFixture(t);
  const session = await reopen(openDatabase);
  const original = { label: 'Water', weekdayMask: 127, quantity: { unit: 'L', target: 2500, increment: 1250 } };
  assert.deepEqual(await session.saveHabit(original, null, today), { saved: true });
  const habitId = session.getSnapshot().habits.find(({ label }) => label === 'Water').id;
  const record = (current, date = today) => current.getSnapshot().quantityEntries.get(localDateKey(date)).get(habitId);
  const status = (current, date = today) => {
    const { checkIns, habits, quantityEntries } = current.getSnapshot();
    return checkInStatus(checkIns, date, habits.find(({ id }) => id === habitId), date, quantityEntries);
  };
  await session.changeQuantity(today, habitId, 'add', today);
  assert.equal(status(session), 'Partial');
  await session.changeQuantity(today, habitId, 'add', today);
  assert.equal(status(session), 'Done');
  assert.equal(record(session).amount, 2500);
  await session.changeQuantity(today, habitId, 'add', today);
  assert.equal(status(session), 'Done');
  assert.equal(record(session).amount, 3750);
  assert.match((await session.saveHabit({ ...original, quantity: { ...original.quantity, unit: 'mL' } }, habitId, today)).error, /unit/);

  await session.saveHabit({ ...original, quantity: { unit: 'L', target: 4000, increment: 500 } }, habitId, today);
  const reopened = await reopen(openDatabase);
  await reopened.changeQuantity(today, habitId, 'undo', today);
  assert.equal(record(reopened).amount, 2500);
  assert.equal(status(reopened), 'Done');
  assert.equal(record(reopened).previousAmount, null);
  await reopened.changeQuantity(today, habitId, 'undo', today);
  assert.equal(record(reopened).amount, 2500);

  const nextMonday = new Date(2027, 0, 4, 12);
  await reopened.changeQuantity(nextMonday, habitId, 'add', nextMonday);
  assert.equal(record(reopened, nextMonday).amount, 500);
  assert.equal(status(reopened, nextMonday), 'Partial');
  assert.equal(status(reopened), 'Done');
  assert.equal(reopened.getSnapshot().habits.find(({ id }) => id === habitId).schedule.at(-1).target, 4000);
  assert.deepEqual(reopened.getSnapshot().checkIns, new Map());
});

test('quantity failure rolls back, retries an unchanged write, and ignores a stale revision after undo', async (t) => {
  const openDatabase = databaseFixture(t);
  const db = openDatabase();
  const run = db.runAsync;
  let rollBack = true;
  db.runAsync = async (sql, ...params) => {
    const result = await run(sql, ...params);
    if (rollBack && sql.includes('INSERT INTO habit_quantity_entries')) throw new Error('Rolled back quantity');
    return result;
  };
  const storage = createCheckInStorage(async () => db);
  const attempts = [];
  let loseAcknowledgement = true;
  const session = createCheckInSession({
    ...storage,
    async saveQuantity(change) {
      attempts.push(change);
      const result = await storage.saveQuantity(change);
      if (loseAcknowledgement) throw new Error('Committed quantity acknowledgement lost');
      return result;
    },
  });
  await session.load();
  const quantity = { unit: 'km', target: 300, increment: 100 };
  await session.saveHabit({ label: 'Distance', weekdayMask: 127, quantity }, null, today);
  const habitId = session.getSnapshot().habits.find(({ label }) => label === 'Distance').id;
  const readEntry = (data) => data.quantityEntries?.get(localDateKey(today)).get(habitId);

  await session.changeQuantity(today, habitId, 'add', today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(readEntry(await storage.load()), undefined);
  rollBack = false;
  assert.equal(await session.retrySave(), false);
  assert.equal(readEntry(session.getSnapshot()), undefined);
  assert.equal(readEntry(await storage.load()).amount, 100);
  loseAcknowledgement = false;
  assert.equal(await session.retrySave(), true);
  assert.deepEqual(attempts, Array(3).fill(attempts[0]));
  await session.changeQuantity(today, habitId, 'undo', today);
  assert.equal(readEntry(session.getSnapshot()).amount, 0);
  assert.equal(readEntry((await storage.saveQuantity(attempts[0])).conflict).amount, 0);

  for (const [text, expected] of [['0.001', 1], [',5', 500], ['1.250', 1250], ['999999.999', 999999999], ['1000000', 0], ['3.0001', 0], ['-1', 0]]) {
    assert.equal(parseQuantityAmount(text), expected);
  }
});

test('yesterday and today survive reopening SQLite, and undo removes only one record', async (t) => {
  const openDatabase = databaseFixture(t);
  const firstSession = await reopen(openDatabase);
  await firstSession.toggle(yesterday, stretch, today);
  await firstSession.toggle(yesterday, meditate, today);
  await firstSession.toggle(today, stretch, today);

  const reopened = await reopen(openDatabase);
  assert.equal(checkInStatus(reopened.getSnapshot().checkIns, yesterday, stretch, today), 'Done');
  assert.equal(checkInStatus(reopened.getSnapshot().checkIns, yesterday, meditate, today), 'Done');
  assert.equal(checkInStatus(reopened.getSnapshot().checkIns, today, stretch, today), 'Done');
  await reopened.toggle(yesterday, stretch, today);

  const afterUndo = await reopen(openDatabase);
  assert.equal(checkInStatus(afterUndo.getSnapshot().checkIns, yesterday, stretch, today), 'Missed');
  assert.equal(checkInStatus(afterUndo.getSnapshot().checkIns, yesterday, meditate, today), 'Done');
  assert.equal(checkInStatus(afterUndo.getSnapshot().checkIns, today, stretch, today), 'Done');
  assert.deepEqual(afterUndo.getSnapshot().checkIns, new Map([
    ['2026-12-31', new Set(['meditate'])],
    ['2027-01-01', new Set(['stretch'])],
  ]));
});

test('reads the lifting dates needed for Nutrition and plan moves without reading the full library', async (t) => {
  const openDatabase = databaseFixture(t);
  const session = await reopen(openDatabase);
  const older = new Date(2021, 11, 31, 12);
  await session.setLifting(older, true, today);
  await session.setLifting(yesterday, true, today);
  await session.toggle(yesterday, stretch, today);
  await session.toggle(today, meditate, today);

  const queries = [];
  const storage = createCheckInStorage(async () => {
    const db = openDatabase();
    return {
      ...db,
      async getAllAsync(sql, ...params) {
        const rows = await db.getAllAsync(sql, ...params);
        queries.push(rows.length);
        return rows;
      },
    };
  });
  assert.deepEqual(await storage.completedLifting('2027-01-01'), new Set());
  assert.deepEqual(await storage.completedLifting('2027-01-01', '2026-12-31'), new Set(['2026-12-31']));
  assert.deepEqual(await storage.completedLifting('2026-12-31', '2021-12-31'), new Set(['2021-12-31', '2026-12-31']));
  assert.deepEqual(queries, [1, 0, 1, 2]); // Schema version, then only matching dates.
  assert.deepEqual((await storage.load()).checkIns, new Map([
    ['2021-12-31', new Set(['lifting'])],
    ['2026-12-31', new Set(['lifting', 'stretch'])],
    ['2027-01-01', new Set(['meditate'])],
  ]));
  await storage.save({ habitId: 'lifting', dateKey: '2026-12-31', done: false });
  assert.deepEqual(await storage.completedLifting('2026-12-31'), new Set());
});

test('weekly review recalculates after a saved past correction without changing other totals', async (t) => {
  const openDatabase = databaseFixture(t);
  const session = await reopen(openDatabase);
  const wednesday = new Date(2027, 0, 6);
  const currentWeek = weekFor(wednesday, 0);
  const previousWeek = weekFor(wednesday, -1);
  const previousMonday = previousWeek[0].date;
  const previousTuesday = previousWeek[1].date;
  await session.toggle(previousMonday, stretch, wednesday);
  await session.toggle(previousTuesday, meditate, wednesday);
  await session.toggle(wednesday, stretch, wednesday);
  await session.setLifting(previousTuesday, true, wednesday);

  const before = session.getSnapshot().checkIns;
  assert.deepEqual(summarizeHabitWeek(before, previousWeek, stretch, wednesday), { completed: 1, due: 7 });

  await session.toggle(previousTuesday, stretch, wednesday);
  const reopened = (await reopen(openDatabase)).getSnapshot().checkIns;
  assert.deepEqual(summarizeHabitWeek(reopened, previousWeek, stretch, wednesday), { completed: 2, due: 7 });
  assert.deepEqual(summarizeHabitWeek(reopened, previousWeek, meditate, wednesday), { completed: 1, due: 7 });
  assert.deepEqual(summarizeHabitWeek(reopened, currentWeek, stretch, wednesday), { completed: 1, due: 3 });
  assert.deepEqual(liftingWeek(reopened, previousWeek), liftingWeek(before, previousWeek));
});

test('a failed save preserves the last committed marks and Retry saves the same change', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  const writes = [];
  const session = createCheckInSession({
    ...storage,
    async save(change) {
      writes.push(change);
      if (writes.length === 2) throw new Error('Write rejected');
      await storage.save(change);
    },
  });
  await session.load();
  await session.toggle(yesterday, stretch, today);
  const previous = session.getSnapshot().checkIns;

  await session.toggle(today, stretch, today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(session.getSnapshot().checkIns, previous);
  assert.deepEqual((await storage.load()).checkIns, previous);
  await session.toggle(today, meditate, today);
  assert.equal(writes.length, 2);

  await Promise.all([session.retrySave(), session.retrySave()]);
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2], writes[1]);
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.equal(checkInStatus(session.getSnapshot().checkIns, today, stretch, today), 'Done');
  assert.deepEqual((await reopen(openDatabase)).getSnapshot().checkIns, session.getSnapshot().checkIns);
});

test('retry remains idempotent when SQLite committed but the write was reported as failed', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  let failAcknowledgement = true;
  const session = createCheckInSession({
    ...storage,
    async save(change) {
      await storage.save(change);
      if (failAcknowledgement) throw new Error('Write acknowledgement lost');
    },
  });
  await session.load();
  await session.toggle(today, stretch, today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(session.getSnapshot().checkIns.size, 0);
  failAcknowledgement = false;
  await session.retrySave();
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.deepEqual((await storage.load()).checkIns, new Map([['2027-01-01', new Set(['stretch'])]]));

  failAcknowledgement = true;
  await session.toggle(today, stretch, today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(checkInStatus(session.getSnapshot().checkIns, today, stretch, today), 'Done');
  failAcknowledgement = false;
  await session.retrySave();
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.equal(session.getSnapshot().checkIns.size, 0);
  assert.equal((await storage.load()).checkIns.size, 0);
});

test('initial read failure blocks edits and retry loads existing check-ins', async (t) => {
  const openDatabase = databaseFixture(t);
  const previousSession = await reopen(openDatabase);
  await previousSession.toggle(yesterday, stretch, today);
  let readCount = 0;
  let writes = 0;
  const storage = createCheckInStorage(async () => {
    const db = openDatabase();
    return {
      ...db,
      async getAllAsync(sql) {
        readCount += 1;
        if (readCount === 1) throw new Error('Read failed');
        return db.getAllAsync(sql);
      },
      async runAsync(...args) {
        writes += 1;
        return db.runAsync(...args);
      },
    };
  });
  const session = createCheckInSession(storage);
  const loading = session.load();
  assert.equal(session.getSnapshot().phase, 'loading');
  await session.toggle(today, stretch, today);
  await loading;

  assert.equal(session.getSnapshot().phase, 'loadError');
  assert.equal(session.getSnapshot().checkIns, undefined);
  await session.toggle(today, stretch, today);
  await session.load();
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.equal(writes, 0);
  assert.deepEqual(session.getSnapshot().checkIns, previousSession.getSnapshot().checkIns);
});

test('only one write can run at a time and visible marks change after commit', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  let releaseFirstWrite;
  const firstWrite = new Promise((resolve) => { releaseFirstWrite = resolve; });
  let writes = 0;
  const session = createCheckInSession({
    ...storage,
    async save(change) {
      writes += 1;
      if (writes === 1) await firstWrite;
      await storage.save(change);
    },
  });
  await session.load();
  const saving = session.toggle(yesterday, stretch, today);
  assert.equal(session.getSnapshot().phase, 'saving');
  assert.equal(session.getSnapshot().checkIns.size, 0);
  await session.toggle(today, stretch, today);
  await session.toggle(yesterday, stretch, today);
  assert.equal(writes, 1);

  releaseFirstWrite();
  await saving;
  await session.toggle(today, stretch, today);
  assert.equal(writes, 2);
  assert.deepEqual((await reopen(openDatabase)).getSnapshot().checkIns, session.getSnapshot().checkIns);
});

test('manual lifting counts each local date once and undo preserves other dates and habits', async (t) => {
  const openDatabase = databaseFixture(t);
  const wednesday = new Date(2027, 0, 6, 18);
  const monday = new Date(2027, 0, 4, 23, 55);
  const tuesday = new Date(2027, 0, 5, 6);
  const thursday = new Date(2027, 0, 7, 9);
  const session = await reopen(openDatabase);

  await session.toggle(monday, stretch, wednesday);
  await session.setLifting(monday, true, wednesday);
  await session.setLifting(new Date(2027, 0, 4, 0, 5), true, wednesday);
  await session.setLifting(tuesday, true, wednesday);
  await session.setLifting(wednesday, true, wednesday);
  await session.setLifting(thursday, true, wednesday);

  const reopened = await reopen(openDatabase);
  const week = weekFor(wednesday, 0);
  const progress = liftingWeek(reopened.getSnapshot().checkIns, week);
  assert.equal(weeklyLiftingGoal, 3);
  assert.equal(progress.completed, 3);
  assert.deepEqual(progress.sessions.map(({ status }) => status), [
    'Completed', 'Completed', 'Completed', 'Rest', 'Rest', 'Rest', 'Rest',
  ]);

  await reopened.setLifting(monday, false, wednesday);
  const afterUndo = (await reopen(openDatabase)).getSnapshot().checkIns;
  assert.equal(hasLifted(afterUndo, monday), false);
  assert.equal(hasLifted(afterUndo, tuesday), true);
  assert.equal(hasLifted(afterUndo, wednesday), true);
  assert.equal(hasLifted(afterUndo, thursday), false);
  assert.equal(checkInStatus(afterUndo, monday, stretch, wednesday), 'Done');
  assert.equal(liftingWeek(afterUndo, week).completed, 2);
});

test('retry after local Sunday midnight saves once in the original week and leaves the new week at zero', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  const sunday = new Date(2027, 0, 10, 23, 59, 59);
  const monday = new Date(2027, 0, 11, 0, 0, 1);
  const changes = [];
  const session = createCheckInSession({
    ...storage,
    async save(change) {
      changes.push(change);
      await storage.save(change);
      if (changes.length === 1) throw new Error('Write acknowledgement lost');
    },
  });
  await session.load();
  await session.setLifting(sunday, true, sunday);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(liftingWeek(session.getSnapshot().checkIns, weekFor(sunday, 0)).completed, 0);

  await session.retrySave();
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.deepEqual(changes, [
    { dateKey: '2027-01-10', habitId: 'lifting', done: true },
    { dateKey: '2027-01-10', habitId: 'lifting', done: true },
  ]);
  const reopened = (await reopen(openDatabase)).getSnapshot().checkIns;
  assert.deepEqual(reopened, new Map([['2027-01-10', new Set(['lifting'])]]));
  const priorWeek = liftingWeek(reopened, weekFor(monday, -1));
  assert.equal(priorWeek.completed, 1);
  assert.equal(priorWeek.sessions[0].status, 'Rest');
  assert.equal(priorWeek.sessions[6].status, 'Completed');
  assert.equal(liftingWeek(reopened, weekFor(monday, 0)).completed, 0);
});

test('migration preserves old records, preset identities and dated due decisions through later edits', async (t) => {
  const openDatabase = databaseFixture(t);
  await openDatabase().execAsync(`
    CREATE TABLE habit_check_ins (
      date_key TEXT NOT NULL,
      habit_id TEXT NOT NULL,
      PRIMARY KEY (date_key, habit_id)
    );
    INSERT INTO habit_check_ins VALUES ('2026-12-31', 'code'), ('2027-01-01', 'lifting');
  `);

  const session = await reopen(openDatabase);
  const code = session.getSnapshot().habits.find(({ id }) => id === 'code');
  const monday = new Date(2027, 0, 4);
  const wednesday = new Date(2027, 0, 6);
  const sunday = new Date(2027, 0, 10);
  const secondMonday = new Date(2027, 0, 11);
  const mondayOnly = 1 << 1;
  const tuesdayOnly = 1 << 2;
  const wednesdayOnly = 1 << 3;

  assert.equal(code.label, 'Code');
  assert.equal(checkInStatus(session.getSnapshot().checkIns, yesterday, code, today), 'Done');
  assert.deepEqual(await session.saveHabit({ label: '  Build  ', weekdayMask: tuesdayOnly }, code.id, today), { saved: true });
  await session.saveHabit({ label: 'Build', weekdayMask: mondayOnly }, code.id, today);
  await session.toggle(monday, code, monday);
  await session.saveHabit({ label: 'Build projects', weekdayMask: mondayOnly }, code.id, wednesday);
  assert.equal(session.getSnapshot().habits.find(({ id }) => id === code.id).schedule.length, 2);
  await session.saveHabit({ label: 'Build projects', weekdayMask: wednesdayOnly }, code.id, sunday);

  const { habits: savedHabits, checkIns } = (await reopen(openDatabase)).getSnapshot();
  const saved = savedHabits.find(({ id }) => id === code.id);
  assert.deepEqual(savedHabits.map(({ id }) => id), ['stretch', 'meditate', 'read', 'code']);
  assert.equal(saved.label, 'Build projects');
  assert.deepEqual(saved.schedule, [
    ...code.schedule,
    { from: '2027-01-04', weekdayMask: mondayOnly },
    { from: '2027-01-11', weekdayMask: wednesdayOnly },
  ]);
  assert.deepEqual(summarizeHabitWeek(checkIns, weekFor(today, 0), saved, secondMonday), { completed: 1, due: 5 });
  assert.deepEqual(summarizeHabitWeek(checkIns, weekFor(monday, 0), saved, secondMonday), { completed: 1, due: 1 });
  assert.equal(checkInStatus(checkIns, yesterday, saved, secondMonday), 'Done');
  assert.equal(checkInStatus(checkIns, today, saved, secondMonday), 'Missed');
  assert.equal(checkInStatus(checkIns, wednesday, saved, secondMonday), 'Rest');
  assert.equal(checkInStatus(checkIns, secondMonday, saved, secondMonday), 'Rest');
  assert.equal(checkInStatus(checkIns, weekFor(secondMonday, 0)[2].date, saved, secondMonday), 'Later');
  assert.equal(hasLifted(checkIns, today), true);
});

test('a custom habit has no due days before creation and keeps its ID and first check-in after a rename', async (t) => {
  const openDatabase = databaseFixture(t);
  const session = await reopen(openDatabase);
  const wednesday = new Date(2027, 0, 6);
  const thursday = new Date(2027, 0, 7);
  const friday = new Date(2027, 0, 8);
  const monday = new Date(2027, 0, 11);
  const weekdayMask = (1 << 1) | (1 << 3) | (1 << 5);

  assert.deepEqual(await session.saveHabit({ label: 'Walk', weekdayMask }, null, wednesday), { saved: true });
  const habit = session.getSnapshot().habits.find(({ label }) => label === 'Walk');
  await session.toggle(weekFor(wednesday, 0)[0].date, habit, friday);
  await session.toggle(wednesday, habit, friday);
  await session.saveHabit({ label: 'Walk outside', weekdayMask: 1 << 1 }, habit.id, thursday);

  const reopened = (await reopen(openDatabase)).getSnapshot();
  const saved = reopened.habits.find(({ label }) => label === 'Walk outside');
  assert.equal(saved.id, habit.id);
  assert.deepEqual(saved.schedule, [
    { from: '2027-01-06', weekdayMask },
    { from: '2027-01-11', weekdayMask: 1 << 1 },
  ]);
  assert.deepEqual(summarizeHabitWeek(reopened.checkIns, weekFor(wednesday, -1), saved, friday), { completed: 0, due: 0 });
  assert.deepEqual(summarizeHabitWeek(reopened.checkIns, weekFor(wednesday, 0), saved, friday), { completed: 1, due: 2 });
  assert.equal(checkInStatus(reopened.checkIns, wednesday, saved, monday), 'Done');
  assert.equal(checkInStatus(reopened.checkIns, friday, saved, monday), 'Missed');
  assert.equal(checkInStatus(reopened.checkIns, monday, saved, monday), 'Open');
});

test('habit validation rejects blank, duplicate and reserved names and an empty schedule', async (t) => {
  const session = await reopen(databaseFixture(t));
  const code = session.getSnapshot().habits.find(({ id }) => id === 'code');
  const cases = [
    ['  ', 127, null, 'Enter a habit name.'],
    ['  sTrEtCh ', 127, null, 'A habit already uses this name.'],
    ['  sTrEtCh ', 127, code.id, 'A habit already uses this name.'],
    [' LIFTING ', 127, null, 'Lifting is reserved.'],
    ['Walk', 0, null, 'Choose at least one weekday.'],
  ];
  for (const [label, weekdayMask, id, error] of cases) {
    assert.deepEqual(await session.saveHabit({ label, weekdayMask }, id, today), { saved: false, error });
  }
  assert.deepEqual(session.getSnapshot().habits, habits);
  assert.deepEqual(await session.saveHabit({ label: 'CODE', weekdayMask: 62 }, code.id, today), { saved: true });
  const renamed = session.getSnapshot().habits.find(({ id }) => id === code.id);
  assert.equal(renamed.label, 'CODE');
  assert.deepEqual(renamed.schedule, code.schedule);
});

test('a partially failed habit write rolls back and retry serializes subsequent writes', async (t) => {
  const openDatabase = databaseFixture(t);
  let failSchedule = false;
  let scheduleWrites = 0;
  const storage = createCheckInStorage(async () => {
    const db = openDatabase();
    return {
      ...db,
      async runAsync(sql, ...params) {
        if (sql.includes('INSERT INTO habit_schedules')) {
          scheduleWrites += 1;
          if (failSchedule) throw new Error('Schedule write rejected');
        }
        return db.runAsync(sql, ...params);
      },
    };
  });
  const session = createCheckInSession(storage);
  await session.load();
  failSchedule = true;
  const saving = session.saveHabit({ label: 'Mobility', weekdayMask: 1 << 1 }, stretch.id, today);
  assert.equal(session.getSnapshot().phase, 'saving');
  assert.deepEqual(await session.saveHabit({ label: 'Walk', weekdayMask: 127 }, null, today), { saved: false });
  await session.toggle(today, stretch, today);
  const readingDuringSave = storage.load();
  assert.deepEqual(await saving, { saved: false });
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.deepEqual(await readingDuringSave, { habits, checkIns: new Map() });
  assert.equal(scheduleWrites, 5);

  failSchedule = false;
  assert.deepEqual(await Promise.all([session.retryHabitSave(today), session.retryHabitSave(today)]), [
    { saved: true }, { saved: false },
  ]);
  assert.equal(scheduleWrites, 6);
  const reopened = (await reopen(openDatabase)).getSnapshot();
  assert.equal(reopened.habits[0].label, 'Mobility');
  assert.equal(reopened.habits[0].schedule.length, 2);
  assert.equal(reopened.checkIns.size, 0);
});

test('retrying a habit creation after lost acknowledgement preserves its ID and effective date', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  const changes = [];
  const session = createCheckInSession({
    ...storage,
    async saveHabit(change) {
      changes.push(change);
      const saved = await storage.saveHabit(change);
      if (changes.length === 1) throw new Error('Acknowledgement lost');
      return saved;
    },
  });
  await session.load();
  await session.saveHabit({ label: 'Walk', weekdayMask: 127 }, null, today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(session.getSnapshot().habits.length, 4);
  assert.deepEqual(await session.retryHabitSave(today), { saved: true });
  assert.deepEqual(changes, [changes[0], changes[0]]);
  const reopened = (await reopen(openDatabase)).getSnapshot();
  assert.deepEqual(reopened.habits.slice(4), [
    { id: changes[0].id, label: 'Walk', archived: false, schedule: [{ from: '2027-01-01', weekdayMask: 127 }] },
  ]);
});

test('retry after the effective Monday reconciles a rolled-back edit and leaves the prior week intact', async (t) => {
  const openDatabase = databaseFixture(t);
  const sunday = new Date(2027, 0, 3);
  const monday = new Date(2027, 0, 4);
  const tuesday = new Date(2027, 0, 5);
  let scheduleAttempts = 0;
  let rejectSchedule = false;
  const storage = createCheckInStorage(async () => {
    const db = openDatabase();
    return {
      ...db,
      async runAsync(sql, ...params) {
        if (sql.includes('INSERT INTO habit_schedules') && sql.includes('ON CONFLICT')) {
          scheduleAttempts += 1;
          if (rejectSchedule) throw new Error('Schedule write rejected before commit');
        }
        return db.runAsync(sql, ...params);
      },
    };
  });
  const session = createCheckInSession(storage);
  await session.load();
  const draft = { label: 'Mobility', weekdayMask: 1 << 2 };
  rejectSchedule = true;
  await session.saveHabit(draft, stretch.id, sunday);
  assert.equal(session.getSnapshot().phase, 'saveError');
  rejectSchedule = false;
  assert.deepEqual(await session.retryHabitSave(tuesday), {
    saved: false, error: 'The start date changed. Check the date and save again.',
  });
  assert.equal(scheduleAttempts, 1);
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.deepEqual(session.getSnapshot().habits[0], stretch);
  await session.toggle(monday, stretch, tuesday);
  await session.saveHabit(draft, stretch.id, tuesday);
  const reopened = (await reopen(openDatabase)).getSnapshot();
  const saved = reopened.habits[0];
  assert.equal(saved.label, 'Mobility');
  assert.deepEqual(saved.schedule, [...stretch.schedule, { from: '2027-01-11', weekdayMask: 1 << 2 }]);
  assert.equal(checkInStatus(reopened.checkIns, monday, saved, tuesday), 'Done');
  assert.equal(scheduleAttempts, 2);
});

for (const committed of [false, true]) {
  test(`retry after midnight reconciles a ${committed ? 'committed' : 'rolled-back'} habit creation`, async (t) => {
    const openDatabase = databaseFixture(t);
    const storage = createCheckInStorage(async () => openDatabase());
    const changes = [];
    const session = createCheckInSession({
      ...storage,
      async saveHabit(change) {
        changes.push(change);
        if (changes.length === 1) {
          if (committed) await storage.saveHabit(change);
          throw new Error('Creation failed');
        }
        return storage.saveHabit(change);
      },
    });
    const sunday = new Date(2027, 0, 3, 23, 59);
    const monday = new Date(2027, 0, 4, 0, 1);
    const draft = { label: 'Walk', weekdayMask: 127 };
    await session.load();
    await session.saveHabit(draft, null, sunday);
    assert.equal(session.getSnapshot().phase, 'saveError');
    assert.equal((await session.retryHabitSave(monday)).saved, committed);
    assert.equal(changes.length, 1);
    assert.equal(session.getSnapshot().phase, 'ready');
    assert.equal(session.getSnapshot().habits.length, committed ? 5 : 4);
    if (!committed) await session.saveHabit(draft, null, monday);
    const reopened = (await reopen(openDatabase)).getSnapshot();
    const saved = reopened.habits[4];
    assert.equal(reopened.habits.length, 5);
    assert.equal(saved.id, changes.at(-1).id);
    assert.equal(checkInStatus(reopened.checkIns, sunday, saved, monday), committed ? 'Missed' : 'Rest');
    assert.equal(checkInStatus(reopened.checkIns, monday, saved, monday), 'Open');
  });
}

test('the H7 schema migrates, archives history read-only, and restores the same habit after reopening', async (t) => {
  const openDatabase = databaseFixture(t);
  await openDatabase().execAsync(`
    CREATE TABLE habit_check_ins (
      date_key TEXT NOT NULL, habit_id TEXT NOT NULL, PRIMARY KEY (date_key, habit_id)
    );
    CREATE TABLE habits (
      id TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE CHECK (name_key <> 'lifting')
    );
    CREATE TABLE habit_schedules (
      habit_id TEXT NOT NULL REFERENCES habits(id), effective_from TEXT NOT NULL,
      weekday_mask INTEGER NOT NULL CHECK (weekday_mask BETWEEN 1 AND 127),
      PRIMARY KEY (habit_id, effective_from)
    );
    INSERT INTO habits VALUES ('walk', 'Walk', 'walk'), ('stretch', 'Stretch', 'stretch');
    INSERT INTO habit_schedules VALUES ('walk', '2026-12-28', 16), ('walk', '2027-01-04', 2),
      ('stretch', '0000-01-01', 127);
    INSERT INTO habit_check_ins VALUES ('2026-12-31', 'walk'), ('2027-01-01', 'stretch'), ('2027-01-01', 'lifting');
    PRAGMA user_version = 1;
  `);
  const session = await reopen(openDatabase);
  const original = session.getSnapshot();
  const walk = original.habits[0];
  const week = weekFor(today, 0);
  assert.deepEqual(walk, {
    id: 'walk', label: 'Walk', archived: false,
    schedule: [{ from: '2026-12-28', weekdayMask: 16 }, { from: '2027-01-04', weekdayMask: 2 }],
  });
  assert.deepEqual(await session.changeHabitLifecycle({ action: 'archive', id: walk.id }), { saved: true });

  const reopened = await reopen(openDatabase);
  const archived = reopened.getSnapshot();
  assert.deepEqual(archived.habits[0], { ...walk, archived: true });
  assert.deepEqual(activeHabitsForWeek(archived.habits, week).map(({ id }) => id), ['stretch']);
  assert.deepEqual(activeHabitsForWeek(archived.habits, weekFor(today, 1)).map(({ id }) => id), ['stretch']);
  assert.equal(checkInStatus(archived.checkIns, yesterday, archived.habits[0], today), 'Done');
  await reopened.toggle(yesterday, walk, today);
  assert.deepEqual(reopened.getSnapshot().checkIns, original.checkIns);
  assert.equal((await reopened.saveHabit({ label: 'New Walk', weekdayMask: 127 }, walk.id, today)).saved, false);
  assert.deepEqual(await reopened.changeHabitLifecycle({ action: 'restore', id: walk.id }), { saved: true });

  const restored = (await reopen(openDatabase)).getSnapshot();
  assert.deepEqual(restored, original);
  assert.deepEqual(activeHabitsForWeek(restored.habits, week), original.habits);
  assert.deepEqual(summarizeHabitWeek(restored.checkIns, week, walk, today), { completed: 1, due: 1 });
  assert.equal(liftingWeek(restored.checkIns, week).completed, 1);
  assert.deepEqual(await openDatabase().getAllAsync('PRAGMA user_version').then((rows) => rows[0].user_version), 3);
});

test('deletion requires an archived habit and the confirmed check-in count, and preserves lifting and other habits', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  const session = createCheckInSession(storage);
  await session.load();
  await session.toggle(yesterday, stretch, today);
  await session.toggle(today, stretch, today);
  await session.toggle(today, meditate, today);
  await session.setLifting(today, true, today);
  const week = weekFor(today, 0);
  const before = session.getSnapshot();
  const meditateProgress = summarizeHabitWeek(before.checkIns, week, meditate, today);
  const liftingProgress = liftingWeek(before.checkIns, week);
  const deleteStretch = { action: 'delete', id: stretch.id, confirmedCheckIns: 2 };
  assert.match((await session.changeHabitLifecycle(deleteStretch)).error, /Archive this habit/);
  assert.match((await storage.changeHabitLifecycle(deleteStretch)).error, /Archive this habit/);
  for (const action of ['archive', 'restore', 'delete']) {
    const change = { action, id: 'lifting', confirmedCheckIns: 1 };
    assert.match((await session.changeHabitLifecycle(change)).error, /managed separately/);
    assert.match((await storage.changeHabitLifecycle(change)).error, /managed separately/);
  }
  assert.deepEqual(session.getSnapshot(), before);

  await session.changeHabitLifecycle({ action: 'archive', id: stretch.id });
  const archived = session.getSnapshot();
  assert.equal(countHabitCheckIns(archived.checkIns, stretch.id), 2);
  // An unconfirmed delete intent cannot remove the habit or its marks.
  assert.match((await session.changeHabitLifecycle({ action: 'delete', id: stretch.id })).error, /Review the new count/);
  assert.deepEqual(await storage.load(), { checkIns: archived.checkIns, habits: archived.habits });

  // Another session can restore, check in, and re-archive while the first session has an old count.
  await storage.changeHabitLifecycle({ action: 'restore', id: stretch.id });
  await storage.save({ habitId: stretch.id, dateKey: '2026-12-30', done: true });
  await storage.changeHabitLifecycle({ action: 'archive', id: stretch.id });
  assert.match((await session.changeHabitLifecycle(deleteStretch)).error, /Review the new count/);
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.equal(countHabitCheckIns(session.getSnapshot().checkIns, stretch.id), 3);
  assert.deepEqual(await session.changeHabitLifecycle({ ...deleteStretch, confirmedCheckIns: 3 }), { saved: true });

  const after = (await reopen(openDatabase)).getSnapshot();
  assert.equal(after.habits.some(({ id }) => id === stretch.id), false);
  assert.equal(countHabitCheckIns(after.checkIns, stretch.id), 0);
  assert.deepEqual(summarizeHabitWeek(after.checkIns, week, meditate, today), meditateProgress);
  assert.deepEqual(liftingWeek(after.checkIns, week), liftingProgress);
  const db = openDatabase();
  assert.deepEqual(await db.getAllAsync('SELECT id FROM habits WHERE id = ?', stretch.id), []);
  assert.deepEqual(await db.getAllAsync('SELECT * FROM habit_schedules WHERE habit_id = ?', stretch.id), []);
  assert.deepEqual(await db.getAllAsync('SELECT * FROM habit_check_ins WHERE habit_id = ?', stretch.id), []);
});

test('stale sessions cannot edit archived marks or recreate check-ins for a deleted habit', async (t) => {
  const openDatabase = databaseFixture(t);
  const storage = createCheckInStorage(async () => openDatabase());
  const manager = createCheckInSession(storage);
  await manager.load();
  await manager.toggle(yesterday, stretch, today);
  const staleAtArchive = createCheckInSession(storage);
  const staleAtDelete = createCheckInSession(storage);
  await Promise.all([staleAtArchive.load(), staleAtDelete.load()]);

  assert.deepEqual(await manager.changeHabitLifecycle({ action: 'archive', id: stretch.id }), { saved: true });
  await staleAtArchive.toggle(yesterday, stretch, today);
  assert.deepEqual(staleAtArchive.getSnapshot(), manager.getSnapshot());
  assert.equal(countHabitCheckIns((await storage.load()).checkIns, stretch.id), 1);
  assert.equal(await staleAtArchive.retrySave(), false);

  const deletion = { action: 'delete', id: stretch.id, confirmedCheckIns: 1 };
  assert.deepEqual(await manager.changeHabitLifecycle(deletion), { saved: true });
  await staleAtDelete.toggle(today, stretch, today);
  assert.deepEqual(staleAtDelete.getSnapshot(), manager.getSnapshot());
  assert.equal(await staleAtDelete.retrySave(), false);
  await staleAtDelete.toggle(today, meditate, today);
  await staleAtDelete.setLifting(today, true, today);

  const reopened = (await reopen(openDatabase)).getSnapshot();
  assert.deepEqual(reopened, staleAtDelete.getSnapshot());
  assert.deepEqual(reopened.checkIns, new Map([['2027-01-01', new Set(['meditate', 'lifting'])]]));
  assert.deepEqual(await openDatabase().getAllAsync('SELECT * FROM habit_check_ins WHERE habit_id = ?', stretch.id), []);
});

for (const action of ['archive', 'restore', 'delete']) {
  test(`habit ${action} rolls back a partial failure and retries a lost acknowledgement idempotently`, async (t) => {
    const openDatabase = databaseFixture(t);
    let failWrite = false;
    let loseAcknowledgement = false;
    const storage = createCheckInStorage(async () => {
      const db = openDatabase();
      return {
        ...db,
        async runAsync(sql, ...params) {
          const result = await db.runAsync(sql, ...params);
          if (failWrite && /UPDATE habits SET archived|DELETE FROM habit_schedules/.test(sql)) {
            throw new Error('Interrupted after a write');
          }
          return result;
        },
      };
    });
    const attempts = [];
    const session = createCheckInSession({
      ...storage,
      async changeHabitLifecycle(change) {
        attempts.push(change);
        const result = await storage.changeHabitLifecycle(change);
        if (loseAcknowledgement) throw new Error('Acknowledgement lost');
        return result;
      },
    });
    await session.load();
    await session.toggle(today, stretch, today);
    if (action !== 'archive') await session.changeHabitLifecycle({ action: 'archive', id: stretch.id });
    attempts.length = 0;
    const before = session.getSnapshot();
    const expectedHabits = action === 'delete'
      ? before.habits.slice(1)
      : [{ ...before.habits[0], archived: action === 'archive' }, ...before.habits.slice(1)];
    const expectedCheckIns = action === 'delete' ? new Map() : before.checkIns;
    const change = { action, id: stretch.id, confirmedCheckIns: 1 };

    failWrite = true;
    assert.deepEqual(await session.changeHabitLifecycle(change), { saved: false });
    assert.equal(session.getSnapshot().phase, 'saveError');
    assert.deepEqual(await storage.load(), { habits: before.habits, checkIns: before.checkIns });

    failWrite = false;
    loseAcknowledgement = true;
    assert.deepEqual(await session.retryHabitLifecycle(), { saved: false });
    assert.equal(session.getSnapshot().phase, 'saveError');
    assert.deepEqual(session.getSnapshot().habits, before.habits);
    assert.deepEqual(session.getSnapshot().checkIns, before.checkIns);
    assert.deepEqual(await storage.load(), { habits: expectedHabits, checkIns: expectedCheckIns });

    loseAcknowledgement = false;
    assert.deepEqual(await Promise.all([session.retryHabitLifecycle(), session.retryHabitLifecycle()]), [
      { saved: true }, { saved: false },
    ]);
    assert.deepEqual(attempts, [change, change, change]);
    assert.deepEqual(session.getSnapshot(), { phase: 'ready', habits: expectedHabits, checkIns: expectedCheckIns });
    assert.deepEqual((await reopen(openDatabase)).getSnapshot(), session.getSnapshot());
  });
}
