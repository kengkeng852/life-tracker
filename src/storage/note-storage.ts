import { parseLocalDate } from '../dates/local-date.ts';
import { emptyNoteError, normalizeFolderName, NoteFolderError, type Note, type NoteFolder } from '../features/notes/note.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

type NoteRow = Omit<Note, 'text'> & { textJson: string };
type FolderRow = { id: string; nameJson: string };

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
      // Transport the text as JSON so an embedded NUL never crosses the native bridge unescaped.
      const rows = await db.getAllAsync<NoteRow>(`
        SELECT id, json_quote(text) AS textJson, date_key AS dateKey, created_at AS createdAt, folder_id AS folderId
        FROM notes ORDER BY date_key DESC, created_at DESC, id
      `);
      return rows.map(({ textJson, ...row }) => ({ ...row, text: JSON.parse(textJson) as string }));
    },
    async listFolders(): Promise<NoteFolder[]> {
      const db = await database();
      const rows = await db.getAllAsync<FolderRow>('SELECT id, json_quote(name) AS nameJson FROM note_folders ORDER BY name_key, id');
      return rows.map(({ id, nameJson }) => ({ id, name: JSON.parse(nameJson) as string }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async createFolder(id: string, value: string) {
      const { name, nameKey } = normalizeFolderName(value);
      const db = await database();
      const { changes } = await db.runAsync(`
        WITH candidate (id, name, name_key) AS (VALUES (?, ? ->> '$', ? ->> '$'))
        INSERT INTO note_folders (id, name, name_key)
        SELECT id, name, name_key FROM candidate
        WHERE NOT EXISTS (SELECT 1 FROM note_folders WHERE name_key = candidate.name_key AND id <> candidate.id)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key
      `, id, JSON.stringify(name), JSON.stringify(nameKey));
      if (changes === 0) throw new NoteFolderError('A folder with that name already exists. Choose another name.');
    },
    async create(note: Note) {
      const text = verifiedText(note.text);
      if (!parseLocalDate(note.dateKey) || !Number.isSafeInteger(note.createdAt)) {
        throw new RangeError('Invalid capture date.');
      }
      const db = await database();
      await db.runAsync(`
        INSERT INTO notes (id, text, date_key, created_at, folder_id) VALUES (?, ? ->> '$', ?, ?, ? ->> '$')
        ON CONFLICT (id) DO UPDATE SET text = excluded.text, folder_id = excluded.folder_id
      `, note.id, JSON.stringify(text), note.dateKey, note.createdAt, JSON.stringify(note.folderId));
    },
    async update(id: string, text: string, folderId: Note['folderId']) {
      const nextText = verifiedText(text);
      const db = await database();
      const { changes } = await db.runAsync(`UPDATE notes SET text = ? ->> '$', folder_id = ? ->> '$' WHERE id = ?`,
        JSON.stringify(nextText), JSON.stringify(folderId), id);
      if (changes === 0) throw new Error('Note is unavailable.');
    },
  };
}
