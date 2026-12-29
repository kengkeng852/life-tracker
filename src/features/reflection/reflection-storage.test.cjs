const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNoteStorage } = require('../../storage/note-storage.ts');
const { createReflectionStorage } = require('../../storage/reflection-storage.ts');

test('upserts one local date without touching other dates or Notes and reopens both from SQLite', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-reflection-'));
  const path = join(directory, 'planner.db');
  let handle;
  t.after(() => {
    handle?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  async function open() {
    handle ??= new DatabaseSync(path);
    const db = handle;
    return {
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
      runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    };
  }

  const firstDate = '2027-12-31';
  const secondDate = '2028-01-01';
  const note = { id: 'companion', dateKey: firstDate, createdAt: 1830268800000, folderId: null, text: 'A separate note' };
  await createNoteStorage(open).create(note);
  let failOpen = true;
  const reflection = createReflectionStorage(async () => {
    if (failOpen) {
      failOpen = false;
      throw new Error('Could not open SQLite');
    }
    return open();
  });
  await assert.rejects(reflection.readMood(firstDate), /Could not open SQLite/);
  assert.equal(await reflection.readMood(firstDate), null);
  await reflection.saveMood(firstDate, 'okay');
  await reflection.saveMood(secondDate, 'good');
  await reflection.saveMood(firstDate, 'great');
  await reflection.saveMood(firstDate, 'great');
  await assert.rejects(reflection.saveMood(firstDate, 'unknown'), /Invalid mood/);
  await assert.rejects(reflection.saveMood('2027-02-29', 'low'), /Invalid reflection date/);
  await assert.rejects(reflection.readMood('2027-01-01T12:00:00Z'), /Invalid reflection date/);
  handle.close();
  handle = undefined;

  const reopened = createReflectionStorage(open);
  assert.equal(await reopened.readMood(firstDate), 'great');
  assert.equal(await reopened.readMood(secondDate), 'good');
  assert.equal(await reopened.readMood('2028-01-02'), null);
  const db = await open();
  const [count] = await db.getAllAsync('SELECT count(*) AS total FROM daily_reflections');
  assert.equal(count.total, 2);
  assert.deepEqual(await createNoteStorage(open).list(), [note]);
});
