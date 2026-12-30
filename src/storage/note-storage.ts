import { parseLocalDate } from '../dates/local-date.ts';
import { emptyNoteError, normalizeFolderName, NoteFolderError, type Note, type NoteFolder } from '../features/notes/note.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

type NoteRow = Pick<Note, 'dateKey' | 'createdAt'> & { idJson: string; textJson: string; folderIdJson: string };
type FolderRow = { idJson: string; nameJson: string };

const matchingNote = "id = ? ->> '$' AND text = ? ->> '$' AND date_key = ? AND created_at = ? AND folder_id IS (? ->> '$')";

function noteBindings(note: Note) {
  return [JSON.stringify(note.id), JSON.stringify(note.text), note.dateKey, note.createdAt, JSON.stringify(note.folderId)];
}

async function hasNote(db: PlannerDatabase, note: Note) {
  const [match] = await db.getAllAsync<{ found: number }>(`SELECT 1 AS found FROM notes WHERE ${matchingNote}`, ...noteBindings(note));
  return Boolean(match);
}

async function migrateNotes(db: PlannerDatabase) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(notes)');
  if (!columns.some(({ name }) => name === 'folder_id')) {
    await db.execAsync('ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES note_folders(id)');
  }
  // Enforce folder assignments even on SQLite connections without PRAGMA foreign_keys enabled.
  await db.execAsync(`
    CREATE TRIGGER IF NOT EXISTS notes_require_folder_on_insert BEFORE INSERT ON notes
    WHEN NEW.folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM note_folders WHERE id = NEW.folder_id)
    BEGIN
      SELECT RAISE(ABORT, 'Note folder is unavailable.');
    END;
    CREATE TRIGGER IF NOT EXISTS notes_require_folder_on_update BEFORE UPDATE OF folder_id ON notes
    WHEN NEW.folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM note_folders WHERE id = NEW.folder_id)
    BEGIN
      SELECT RAISE(ABORT, 'Note folder is unavailable.');
    END;
  `);
}

function verifiedText(text: string) {
  const trimmed = text.trim();
  if (!trimmed) throw new RangeError(emptyNoteError);
  return trimmed;
}

export function createNoteStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS note_folders (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      text TEXT NOT NULL,
      date_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      folder_id TEXT REFERENCES note_folders(id)
    );
    CREATE INDEX IF NOT EXISTS notes_by_capture ON notes (date_key DESC, created_at DESC, id);
  `, migrateNotes);

  return {
    prepareDatabase: database,
    async list() {
      const db = await database();
      // Transport user text and IDs as JSON so NULs cross the native bridge escaped.
      const rows = await db.getAllAsync<NoteRow>(`
        SELECT json_quote(id) AS idJson, json_quote(text) AS textJson, date_key AS dateKey, created_at AS createdAt,
          json_quote(folder_id) AS folderIdJson
        FROM notes ORDER BY date_key DESC, created_at DESC, id
      `);
      return rows.map(({ idJson, textJson, folderIdJson, ...row }) => ({
        ...row, id: JSON.parse(idJson) as string, text: JSON.parse(textJson) as string, folderId: JSON.parse(folderIdJson) as Note['folderId'],
      }));
    },
    async listFolders(): Promise<NoteFolder[]> {
      const db = await database();
      const rows = await db.getAllAsync<FolderRow>(`
        SELECT json_quote(id) AS idJson, json_quote(name) AS nameJson FROM note_folders ORDER BY name_key, id
      `);
      return rows.map(({ idJson, nameJson }) => ({ id: JSON.parse(idJson) as string, name: JSON.parse(nameJson) as string }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async createFolder(id: string, value: string) {
      const { name, nameKey } = normalizeFolderName(value);
      const db = await database();
      const { changes } = await db.runAsync(`
        WITH candidate (id, name, name_key) AS (VALUES (? ->> '$', ? ->> '$', ? ->> '$'))
        INSERT INTO note_folders (id, name, name_key)
        SELECT id, name, name_key FROM candidate
        WHERE NOT EXISTS (SELECT 1 FROM note_folders WHERE name_key = candidate.name_key AND id <> candidate.id)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key
      `, JSON.stringify(id), JSON.stringify(name), JSON.stringify(nameKey));
      if (changes === 0) throw new NoteFolderError('A folder with that name already exists. Choose another name.', true);
    },
    async create(note: Note) {
      const text = verifiedText(note.text);
      if (!parseLocalDate(note.dateKey) || !Number.isSafeInteger(note.createdAt)) {
        throw new RangeError('Invalid capture date.');
      }
      const db = await database();
      await db.runAsync(`
        INSERT INTO notes (id, text, date_key, created_at, folder_id) VALUES (? ->> '$', ? ->> '$', ?, ?, ? ->> '$')
        ON CONFLICT (id) DO UPDATE SET text = excluded.text, folder_id = excluded.folder_id
      `, JSON.stringify(note.id), JSON.stringify(text), note.dateKey, note.createdAt, JSON.stringify(note.folderId));
    },
    async update(id: string, text: string, folderId: Note['folderId']) {
      const nextText = verifiedText(text);
      const db = await database();
      const { changes } = await db.runAsync(`UPDATE notes SET text = ? ->> '$', folder_id = ? ->> '$' WHERE id = ? ->> '$'`,
        JSON.stringify(nextText), JSON.stringify(folderId), JSON.stringify(id));
      if (changes === 0) throw new Error('Note is unavailable.');
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync(`DELETE FROM notes WHERE id = ? ->> '$'`, JSON.stringify(id));
    },
    async updateMatching(before: Note, text: string, folderId: Note['folderId'], retry = false) {
      const normalized = verifiedText(text);
      const nextText = text === before.text ? text : normalized;
      const db = await database();
      const { changes } = await db.runAsync(
        `UPDATE notes SET text = ? ->> '$', folder_id = ? ->> '$' WHERE ${matchingNote}`,
        JSON.stringify(nextText), JSON.stringify(folderId), ...noteBindings(before),
      );
      return changes > 0 || (retry && await hasNote(db, { ...before, text: nextText, folderId }));
    },
    async removeMatching(note: Note, retry = false) {
      const db = await database();
      const { changes } = await db.runAsync(`DELETE FROM notes WHERE ${matchingNote}`, ...noteBindings(note));
      if (changes > 0) return true;
      if (!retry) return false;
      const [remaining] = await db.getAllAsync<{ found: number }>(
        "SELECT 1 AS found FROM notes WHERE id = ? ->> '$'", JSON.stringify(note.id),
      );
      return !remaining;
    },
    async restoreDeleted(note: Note, retry = false) {
      verifiedText(note.text);
      if (!parseLocalDate(note.dateKey) || !Number.isSafeInteger(note.createdAt)) {
        throw new RangeError('Invalid capture date.');
      }
      const db = await database();
      const { changes } = await db.runAsync(`
        INSERT INTO notes (id, text, date_key, created_at, folder_id)
        VALUES (? ->> '$', ? ->> '$', ?, ?, (SELECT id FROM note_folders WHERE id = ? ->> '$'))
        ON CONFLICT (id) DO NOTHING
      `, ...noteBindings(note));
      if (changes > 0) return true;
      if (!retry) return false;
      const original = await hasNote(db, note);
      if (original || note.folderId === null) return original;
      const [unfiled] = await db.getAllAsync<{ found: number }>(`
        SELECT 1 AS found FROM notes WHERE ${matchingNote}
        AND NOT EXISTS (SELECT 1 FROM note_folders WHERE id = ? ->> '$')
      `, ...noteBindings({ ...note, folderId: null }), JSON.stringify(note.folderId));
      return Boolean(unfiled);
    },
  };
}
