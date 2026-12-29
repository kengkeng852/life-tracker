import { parseLocalDate } from '../dates/local-date.ts';
import { moods, type Mood } from '../features/reflection/mood.ts';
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
    async readMood(dateKey: string) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      const db = await database();
      const [entry] = await db.getAllAsync<{ mood: Mood }>('SELECT mood FROM daily_reflections WHERE date_key = ?', dateKey);
      return entry?.mood ?? null;
    },
    async saveMood(dateKey: string, mood: Mood) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid reflection date.');
      if (!moods.includes(mood)) throw new RangeError('Invalid mood.');
      const db = await database();
      await db.runAsync(`
        INSERT INTO daily_reflections (date_key, mood) VALUES (?, ?)
        ON CONFLICT (date_key) DO UPDATE SET mood = excluded.mood
      `, dateKey, mood);
    },
  };
}
