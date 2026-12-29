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
  let loseAcknowledgement = false;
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
      runAsync: async (sql, ...args) => {
        const result = db.prepare(sql).run(...args);
        if (loseAcknowledgement) {
          loseAcknowledgement = false;
          throw new Error('Write acknowledgement lost');
        }
        return result;
      },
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
  await assert.rejects(reflection.read(firstDate), /Could not open SQLite/);
  assert.equal(await reflection.read(firstDate), null);
  await assert.rejects(reflection.saveText(firstDate, 'No mood yet'), /unavailable/);
  await reflection.saveMood(firstDate, 'okay');
  await reflection.saveMood(secondDate, 'good');
  await reflection.saveText(secondDate, 'A different date');
  loseAcknowledgement = true;
  await assert.rejects(reflection.saveText(firstDate, '  One thought\0with more  '), /acknowledgement lost/);
  await reflection.saveText(firstDate, '  One thought\0with more  ');
  await reflection.saveMood(firstDate, 'great');
  await reflection.saveMood(firstDate, 'great');
  await assert.rejects(reflection.saveText(firstDate, 'x'.repeat(501)), /too long/);
  await assert.rejects(reflection.saveMood(firstDate, 'unknown'), /Invalid mood/);
  await assert.rejects(reflection.saveMood('2027-02-29', 'low'), /Invalid reflection date/);
  await assert.rejects(reflection.read('2027-01-01T12:00:00Z'), /Invalid reflection date/);
  handle.close();
  handle = undefined;

  const reopened = createReflectionStorage(open);
  assert.deepEqual(await reopened.read(firstDate), { mood: 'great', text: 'One thought\0with more' });
  assert.deepEqual(await reopened.read(secondDate), { mood: 'good', text: 'A different date' });
  assert.equal(await reopened.read('2028-01-02'), null);
  const db = await open();
  const [count] = await db.getAllAsync('SELECT count(*) AS total FROM daily_reflections');
  assert.equal(count.total, 2);
  await reopened.saveText(firstDate, '   ');
  assert.deepEqual(await reopened.read(firstDate), { mood: 'great', text: null });
  loseAcknowledgement = true;
  await assert.rejects(reopened.remove(firstDate), /acknowledgement lost/);
  await reopened.remove(firstDate);
  assert.equal(await reopened.read(firstDate), null);
  assert.deepEqual(await reopened.read(secondDate), { mood: 'good', text: 'A different date' });
  assert.deepEqual(await createNoteStorage(open).list(), [note]);
});
