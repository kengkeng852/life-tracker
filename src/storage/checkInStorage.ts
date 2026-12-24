import type { CheckIns } from '../features/habits/checkIns';

export type CheckInChange = {
  dateKey: string;
  habitId: string;
  done: boolean;
};

export type CheckInStorage = {
  load: () => Promise<CheckIns>;
  save: (change: CheckInChange) => Promise<void>;
};

type CheckInRow = { date_key: string; habit_id: string };
type CheckInDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string) => Promise<Row[]>;
  runAsync: (sql: string, dateKey: string, habitId: string) => Promise<unknown>;
};

export function createCheckInStorage(openDatabase: () => Promise<CheckInDatabase>): CheckInStorage {
  let database: Promise<CheckInDatabase> | undefined;

  function getDatabase() {
    database ??= openDatabase().catch((error: unknown) => {
      database = undefined;
      throw error;
    });
    return database;
  }

  return {
    async load() {
      const db = await getDatabase();
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS habit_check_ins (
          date_key TEXT NOT NULL,
          habit_id TEXT NOT NULL,
          PRIMARY KEY (date_key, habit_id)
        )
      `);
      const rows = await db.getAllAsync<CheckInRow>('SELECT date_key, habit_id FROM habit_check_ins');
      const checkIns = new Map<string, Set<string>>();
      for (const { date_key, habit_id } of rows) {
        const habits = checkIns.get(date_key) ?? new Set<string>();
        habits.add(habit_id);
        checkIns.set(date_key, habits);
      }
      return checkIns;
    },
    async save({ dateKey, habitId, done }) {
      const db = await getDatabase();
      if (done) {
        await db.runAsync(`
          INSERT INTO habit_check_ins (date_key, habit_id) VALUES (?, ?)
          ON CONFLICT (date_key, habit_id) DO NOTHING
        `, dateKey, habitId);
      } else {
        await db.runAsync('DELETE FROM habit_check_ins WHERE date_key = ? AND habit_id = ?', dateKey, habitId);
      }
    },
  };
}
