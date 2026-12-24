const { strict: assert } = require('node:assert');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createCheckInStorage } = require('../../storage/checkInStorage.ts');
const { createCheckInSession } = require('./checkInSession.ts');
const { checkInStatus, habits } = require('./checkIns.ts');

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
