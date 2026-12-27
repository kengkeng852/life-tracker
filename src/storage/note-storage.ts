import { parseLocalDate } from '../dates/local-date.ts';
import { emptyNoteError, type Note } from '../features/notes/note.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

type NoteRow = Omit<Note, 'text'> & { textJson: string };

function verifiedText(text: string) {
  const trimmed = text.trim();
  if (!trimmed) throw new RangeError(emptyNoteError);
  return trimmed;
}

export function createNoteStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      text TEXT NOT NULL,
      date_key TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notes_by_capture ON notes (date_key DESC, created_at DESC, id);
  `);

  return {
    prepareDatabase: database,
    async list() {
      const db = await database();
      // Transport the text as JSON so an embedded NUL never crosses the native bridge unescaped.
      const rows = await db.getAllAsync<NoteRow>(`
        SELECT id, json_quote(text) AS textJson, date_key AS dateKey, created_at AS createdAt
        FROM notes ORDER BY date_key DESC, created_at DESC, id
      `);
      return rows.map(({ textJson, ...row }) => ({ ...row, text: JSON.parse(textJson) as string }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async create(note: Note) {
      const text = verifiedText(note.text);
      if (!parseLocalDate(note.dateKey) || !Number.isSafeInteger(note.createdAt)) {
        throw new RangeError('Invalid capture date.');
      }
      const db = await database();
      await db.runAsync(`
        INSERT INTO notes (id, text, date_key, created_at) VALUES (?, ? ->> '$', ?, ?)
        ON CONFLICT (id) DO UPDATE SET text = excluded.text
      `, note.id, JSON.stringify(text), note.dateKey, note.createdAt);
    },
    async update(id: string, text: string) {
      const nextText = verifiedText(text);
      const db = await database();
      const { changes } = await db.runAsync(`UPDATE notes SET text = ? ->> '$' WHERE id = ?`, JSON.stringify(nextText), id);
      if (changes === 0) throw new Error('Note is unavailable.');
    },
  };
}
