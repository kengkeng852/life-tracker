const assert = require('node:assert/strict');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNoteStorage } = require('../../storage/note-storage.ts');

test('reopens notes in capture order with stable dates after edits and a retried insert', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-notes-'));
  const path = join(directory, 'notes.db');
  let handle;
  let failAfterWrite = false;
  t.after(() => {
    handle?.close();
    unlinkSync(path);
    rmdirSync(directory);
  });

  async function open() {
    handle?.close();
    handle = new DatabaseSync(path);
    const db = handle;
    const nativeString = (value) => typeof value === 'string' ? value.split('\0', 1)[0] : value;
    return {
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args.map(nativeString)).map((row) =>
        Object.fromEntries(Object.entries(row).map(([key, value]) => [key, nativeString(value)]))),
      runAsync: async (sql, ...args) => {
        const result = db.prepare(sql).run(...args.map(nativeString));
        if (failAfterWrite) {
          failAfterWrite = false;
          throw new Error('Connection failed after writing');
        }
        return result;
      },
    };
  }

  const notes = createNoteStorage(open);
  const first = { id: await notes.newId(), text: "A thought's first line\0ends here\nความคิด", dateKey: '2026-12-31', createdAt: 1798761000000 };
  const second = { id: await notes.newId(), text: 'Second thought', dateKey: '2027-01-01', createdAt: 1798847400000 };
  const third = { id: await notes.newId(), text: 'Later the same day', dateKey: '2027-01-01', createdAt: second.createdAt + 60_000 };
  failAfterWrite = true;
  await assert.rejects(notes.create(first), /failed after writing/);
  await notes.create(first);
  assert.equal((await notes.list())[0].text, first.text);
  await notes.create(second);
  await notes.create(third);
  await assert.rejects(notes.update(first.id, '   '), RangeError);
  await notes.update(first.id, 'A revised thought\0with a continuation\nความคิด');

  const reopened = createNoteStorage(open);
  assert.deepEqual((await reopened.list()).map((row) => ({ ...row })), [third, second, {
    ...first, text: 'A revised thought\0with a continuation\nความคิด',
  }]);
});
