const assert = require('node:assert/strict');
const { mkdtempSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNoteStorage } = require('../../storage/note-storage.ts');
const { captureDateLabel, captureSections } = require('./note-history.ts');

function noteDatabase(t) {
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

  return { open, failNextWrite: () => { failAfterWrite = true; } };
}

test('reopens notes in capture order with stable dates after edits and a retried insert', async (t) => {
  const { open, failNextWrite } = noteDatabase(t);
  const notes = createNoteStorage(open);
  const first = { id: await notes.newId(), text: "A thought's first line\0ends here\nความคิด", dateKey: '2026-12-31', createdAt: 1798761000000, folderId: null };
  const second = { id: await notes.newId(), text: 'Second thought', dateKey: '2027-01-01', createdAt: 1798847400000, folderId: null };
  const third = { id: await notes.newId(), text: 'Later the same day', dateKey: '2027-01-01', createdAt: second.createdAt + 60_000, folderId: null };
  failNextWrite();
  await assert.rejects(notes.create(first), /failed after writing/);
  await notes.create(first);
  assert.equal((await notes.list())[0].text, first.text);
  await notes.create(second);
  await notes.create(third);
  await assert.rejects(notes.update(first.id, '   ', null), RangeError);
  await notes.update(first.id, 'A revised thought\0with a continuation\nความคิด', null);

  const reopened = createNoteStorage(open);
  const history = await reopened.list();
  const revisedFirst = {
    ...first, text: 'A revised thought\0with a continuation\nความคิด',
  };
  assert.deepEqual(history, [third, second, revisedFirst]);
  assert.deepEqual(captureSections(history), [
    { key: '2027-01-01', data: [third, second] },
    { key: '2026-12-31', data: [revisedFirst] },
  ]);
  assert.equal(captureDateLabel('2027-01-01'), new Date(2027, 0, 1, 12).toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
  }));
});

test('migrates older notes to Unfiled and enforces stable folder names and assignments after reopening', async (t) => {
  const { open, failNextWrite } = noteDatabase(t);
  const legacy = await open();
  await legacy.execAsync(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE notes (id TEXT PRIMARY KEY NOT NULL, text TEXT NOT NULL, date_key TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO notes VALUES ('legacy', 'Saved before folders', '2026-12-31', 1798761000000);
    CREATE TABLE planner_tasks (id TEXT PRIMARY KEY);
    INSERT INTO planner_tasks VALUES ('legacy');
  `);
  const notes = createNoteStorage(async () => {
    const db = await open();
    await db.execAsync('PRAGMA foreign_keys = OFF');
    return db;
  });
  const [before] = await notes.list();
  assert.equal(before.folderId, null);
  assert.equal(before.text, 'Saved before folders');

  await assert.rejects(notes.createFolder('blank', '   '), /Enter a folder name/);
  failNextWrite();
  await assert.rejects(notes.createFolder('study', '  Étude  '), /failed after writing/);
  await notes.createFolder('study', '  Étude  ');
  await assert.rejects(notes.createFolder('duplicate', 'E\u0301TUDE'), /folder with that name already exists/);
  await assert.rejects(notes.update(before.id, before.text, 'missing'), /Note folder is unavailable/);
  await assert.rejects(notes.create({ ...before, id: 'missing-folder-note', folderId: 'missing' }), /Note folder is unavailable/);
  await notes.update(before.id, before.text, 'study');

  const reopened = createNoteStorage(open);
  assert.deepEqual(await reopened.listFolders(), [{ id: 'study', name: 'Étude' }]);
  assert.deepEqual(await reopened.list(), [{ ...before, folderId: 'study' }]);
  const db = await reopened.prepareDatabase();
  assert.deepEqual((await db.getAllAsync('SELECT id FROM planner_tasks')).map(({ id }) => id), ['legacy']);
});

test('retries a scoped note deletion and keeps the same-day note and folder after reopening', async (t) => {
  const { open, failNextWrite } = noteDatabase(t);
  const notes = createNoteStorage(open);
  const folderId = 'same\0folder';
  const target = { id: 'remove\0this', text: 'Remove', dateKey: '2027-01-01', createdAt: 1798847400000, folderId };
  const companion = { ...target, id: 'remove\0other', text: 'Keep' };
  await notes.createFolder(folderId, 'Keep this folder');
  await notes.create(target);
  await notes.create(companion);

  failNextWrite();
  await assert.rejects(notes.remove(target.id), /failed after writing/);
  await notes.remove(target.id);

  const reopened = createNoteStorage(open);
  assert.deepEqual(await reopened.list(), [companion]);
  assert.deepEqual(await reopened.listFolders(), [{ id: folderId, name: 'Keep this folder' }]);
});

test('compares the full captured note before editing or deleting and retries a lost acknowledgement', async (t) => {
  const { open, failNextWrite } = noteDatabase(t);
  const notes = createNoteStorage(open);
  const folderId = 'split\0folder';
  const note = { id: 'note\0one', text: 'Title\r\nA body\0with NUL', dateKey: '2026-12-31', createdAt: 1798761000000, folderId: null };
  await notes.createFolder(folderId, 'Library');
  await notes.create(note);

  failNextWrite();
  await assert.rejects(notes.updateMatching(note, note.text, folderId), /failed after writing/);
  assert.equal(await notes.updateMatching(note, note.text, folderId), false);
  assert.equal(await notes.updateMatching(note, note.text, folderId, true), true);
  const moved = { ...note, folderId };
  assert.deepEqual(await notes.list(), [moved]);
  assert.equal(await notes.removeMatching(note), false);
  assert.equal(await notes.removeMatching({ ...moved, createdAt: moved.createdAt + 1 }), false);

  failNextWrite();
  await assert.rejects(notes.removeMatching(moved), /failed after writing/);
  assert.equal(await notes.removeMatching(moved), false);
  assert.equal(await notes.removeMatching(moved, true), true);

  failNextWrite();
  await assert.rejects(notes.restoreDeleted(moved), /failed after writing/);
  assert.equal(await notes.restoreDeleted(moved), false);
  assert.equal(await notes.restoreDeleted(moved, true), true);
  assert.deepEqual(await createNoteStorage(open).list(), [moved]);
});

test('undo preserves capture identity, falls back to unfiled and never overwrites a reused ID', async (t) => {
  const { open, failNextWrite } = noteDatabase(t);
  const notes = createNoteStorage(open);
  const note = { id: 'old-id', text: 'Saved\0note', dateKey: '2026-12-31', createdAt: 1798761000000, folderId: 'removed-folder' };
  await notes.createFolder(note.folderId, 'Library');
  await notes.create(note);
  assert.equal(await notes.removeMatching(note), true);
  const db = await notes.prepareDatabase();
  await db.runAsync('DELETE FROM note_folders WHERE id = ?', note.folderId);

  failNextWrite();
  await assert.rejects(notes.restoreDeleted(note), /failed after writing/);
  assert.equal(await notes.restoreDeleted(note, true), true);
  const unfiled = { ...note, folderId: null };
  assert.deepEqual(await notes.list(), [unfiled]);
  assert.equal(await notes.removeMatching(unfiled), true);

  const newer = { ...unfiled, text: 'Another note owns this ID', dateKey: '2027-01-01' };
  await notes.create(newer);
  assert.equal(await notes.removeMatching(unfiled, true), false);
  assert.equal(await notes.restoreDeleted(note, true), false);
  assert.deepEqual(await notes.list(), [newer]);
});

test('validates and stores local capture dates without rolling into another month', async (t) => {
  const { open } = noteDatabase(t);
  const notes = createNoteStorage(open);
  const capture = { id: 'capture', text: 'Saved on this day', folderId: null, createdAt: 1798563600000 };
  for (const dateKey of ['', '2026--02', '2026-11-31', '2027-02-29']) {
    await assert.rejects(notes.create({ ...capture, dateKey }), /Invalid capture date/);
  }
  await notes.create({ ...capture, dateKey: '2028-02-29' });
  await notes.create({ ...capture, id: 'earlier', dateKey: '2026-12-24' });
  assert.deepEqual((await notes.list()).map((note) => note.dateKey), ['2028-02-29', '2026-12-24']);
});
