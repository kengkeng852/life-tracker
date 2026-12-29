import { parseLocalDate } from '../dates/local-date.ts';
import { isMood, moods, type Mood } from '../features/reflection/mood.ts';
import { reflectionTextLimit, type Reflection } from '../features/reflection/reflection.ts';
import { preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

export function createReflectionStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS daily_reflections (
      date_key TEXT PRIMARY KEY NOT NULL,
      mood TEXT NOT NULL CHECK (mood IN (${moods.map((mood) => "'" + mood + "'").join(', ')})),
      text TEXT
    );
  `);

  return {
    prepareDatabase: database,
    async read(dateKey: string): Promise<Reflection | null> {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      const db = await database();
      const [entry] = await db.getAllAsync<{ mood: Mood; textJson: string }>(
        'SELECT mood, json_quote(text) AS textJson FROM daily_reflections WHERE date_key = ?', dateKey,
      );
      return entry ? { mood: entry.mood, text: JSON.parse(entry.textJson) as Reflection['text'] } : null;
    },
    async saveMood(dateKey: string, mood: Mood) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      if (!isMood(mood)) throw new RangeError('Invalid mood.');
      const db = await database();
      await db.runAsync(`
        INSERT INTO daily_reflections (date_key, mood) VALUES (?, ?)
        ON CONFLICT (date_key) DO UPDATE SET mood = excluded.mood
      `, dateKey, mood);
    },
    async saveText(dateKey: string, value: string) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      const text = value.trim();
      if (text.length > reflectionTextLimit) throw new RangeError('Reflection is too long.');
      const db = await database();
      // JSON transports embedded NULs safely across the native SQLite bridge.
      const { changes } = await db.runAsync('UPDATE daily_reflections SET text = ? ->> \'$\' WHERE date_key = ?',
        JSON.stringify(text || null), dateKey);
      if (changes === 0) throw new Error('This day’s mood is unavailable.');
    },
    async remove(dateKey: string) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      const db = await database();
      await db.runAsync('DELETE FROM daily_reflections WHERE date_key = ?', dateKey);
    },
  };
}
