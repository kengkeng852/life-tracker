const { strict: assert } = require('node:assert');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createCheckInStorage } = require('../../storage/checkInStorage.ts');
const { createCheckInSession } = require('./checkInSession.ts');
const { checkInStatus, habits, summarizeHabitWeek, weekFor } = require('./checkIns.ts');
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
      getAllAsync: async (sql) => connection.prepare(sql).all(),
      runAsync: async (sql, ...params) => connection.prepare(sql).run(...params),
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
  assert.deepEqual(await storage.load(), previous);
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
  assert.deepEqual(await storage.load(), new Map([['2027-01-01', new Set(['stretch'])]]));

  failAcknowledgement = true;
  await session.toggle(today, stretch, today);
  assert.equal(session.getSnapshot().phase, 'saveError');
  assert.equal(checkInStatus(session.getSnapshot().checkIns, today, stretch, today), 'Done');
  failAcknowledgement = false;
  await session.retrySave();
  assert.equal(session.getSnapshot().phase, 'ready');
  assert.equal(session.getSnapshot().checkIns.size, 0);
  assert.equal((await storage.load()).size, 0);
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
