import { type CheckIns, type Habit, type HabitSchedule, presetHabits } from '../features/habits/checkIns.ts';
import { type HabitChange, habitNameKey, validateHabitDraft } from '../features/habits/habitChanges.ts';

export type CheckInChange = {
  dateKey: string;
  habitId: string;
  done: boolean;
};

export type HabitData = { checkIns: CheckIns; habits: readonly Habit[] };

export type CheckInStorage = {
  load: () => Promise<HabitData>;
  save: (change: CheckInChange) => Promise<void>;
  saveHabit: (change: HabitChange) => Promise<readonly Habit[]>;
};

type CheckInRow = { date_key: string; habit_id: string };
type HabitRow = { id: string; label: string; effective_from: string; weekday_mask: number };
type BindValue = string | number;
type CheckInDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string, ...params: BindValue[]) => Promise<Row[]>;
  runAsync: (sql: string, ...params: BindValue[]) => Promise<unknown>;
  withTransactionAsync: (work: () => Promise<void>) => Promise<void>;
};

async function migrate(db: CheckInDatabase) {
  await db.withTransactionAsync(async () => {
    const [{ user_version }] = await db.getAllAsync<{ user_version: number }>('PRAGMA user_version');
    if (user_version >= 1) return;

    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS habit_check_ins (
        date_key TEXT NOT NULL,
        habit_id TEXT NOT NULL,
        PRIMARY KEY (date_key, habit_id)
      );
      CREATE TABLE habits (
        id TEXT PRIMARY KEY NOT NULL,
        label TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE CHECK (name_key <> 'lifting')
      );
      CREATE TABLE habit_schedules (
        habit_id TEXT NOT NULL REFERENCES habits(id),
        effective_from TEXT NOT NULL,
        weekday_mask INTEGER NOT NULL CHECK (weekday_mask BETWEEN 1 AND 127),
        PRIMARY KEY (habit_id, effective_from)
      );
    `);
    for (const habit of presetHabits) {
      const [schedule] = habit.schedule;
      await db.runAsync('INSERT INTO habits (id, label, name_key) VALUES (?, ?, ?)',
        habit.id, habit.label, habitNameKey(habit.label));
      await db.runAsync('INSERT INTO habit_schedules (habit_id, effective_from, weekday_mask) VALUES (?, ?, ?)',
        habit.id, schedule.from, schedule.weekdayMask);
    }
    await db.execAsync('PRAGMA user_version = 1');
  });
}

async function readHabits(db: CheckInDatabase): Promise<readonly Habit[]> {
  const rows = await db.getAllAsync<HabitRow>(`
    SELECT h.id, h.label, s.effective_from, s.weekday_mask
    FROM habits AS h
    JOIN habit_schedules AS s ON s.habit_id = h.id
    ORDER BY h.rowid, s.effective_from
  `);
  const habits = new Map<string, { id: string; label: string; schedule: HabitSchedule[] }>();
  for (const row of rows) {
    let habit = habits.get(row.id);
    if (!habit) {
      habit = { id: row.id, label: row.label, schedule: [] };
      habits.set(row.id, habit);
    }
    habit.schedule.push({ from: row.effective_from, weekdayMask: row.weekday_mask });
  }
  return [...habits.values()];
}

export function createCheckInStorage(openDatabase: () => Promise<CheckInDatabase>): CheckInStorage {
  let database: CheckInDatabase | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  function withDatabase<Result>(work: (db: CheckInDatabase) => Promise<Result>) {
    // Expo transactions also include other work on the same connection. Queue all reads and writes.
    const result = queue.catch(() => {}).then(async () => {
      if (!database) {
        const opened = await openDatabase();
        await migrate(opened);
        database = opened;
      }
      return work(database);
    });
    queue = result;
    return result;
  }

  return {
    load: () => withDatabase(async (db) => {
      const rows = await db.getAllAsync<CheckInRow>('SELECT date_key, habit_id FROM habit_check_ins');
      const checkIns = new Map<string, Set<string>>();
      for (const { date_key, habit_id } of rows) {
        const habits = checkIns.get(date_key) ?? new Set<string>();
        habits.add(habit_id);
        checkIns.set(date_key, habits);
      }
      return { checkIns, habits: await readHabits(db) };
    }),
    save: ({ dateKey, habitId, done }) => withDatabase(async (db) => {
      if (done) {
        await db.runAsync(`
          INSERT INTO habit_check_ins (date_key, habit_id) VALUES (?, ?)
          ON CONFLICT (date_key, habit_id) DO NOTHING
        `, dateKey, habitId);
      } else {
        await db.runAsync('DELETE FROM habit_check_ins WHERE date_key = ? AND habit_id = ?', dateKey, habitId);
      }
    }),
    saveHabit: (change) => withDatabase(async (db) => {
      const error = validateHabitDraft(change);
      if (error) throw new Error(error);
      const { id, creating, from, weekdayMask } = change;
      const label = change.label.trim();
      const nameKey = habitNameKey(label);
      let habits: readonly Habit[] = [];

      await db.withTransactionAsync(async () => {
        if (creating) {
          // Retrying an acknowledged-late insert uses the same ID and starting date.
          await db.runAsync(`
            INSERT INTO habits (id, label, name_key) VALUES (?, ?, ?)
            ON CONFLICT (id) DO NOTHING
          `, id, label, nameKey);
        } else {
          await db.runAsync('UPDATE habits SET label = ?, name_key = ? WHERE id = ?', label, nameKey, id);
        }

        const [current] = await db.getAllAsync<{ weekday_mask: number }>(`
          SELECT weekday_mask FROM habit_schedules
          WHERE habit_id = ? AND effective_from <= ?
          ORDER BY effective_from DESC LIMIT 1
        `, id, from);
        if (current?.weekday_mask !== weekdayMask) {
          await db.runAsync(`
            INSERT INTO habit_schedules (habit_id, effective_from, weekday_mask)
            VALUES ((SELECT id FROM habits WHERE id = ?), ?, ?)
            ON CONFLICT (habit_id, effective_from) DO UPDATE SET weekday_mask = excluded.weekday_mask
          `, id, from, weekdayMask);
        }
        habits = await readHabits(db);
      });
      return habits;
    }),
  };
}
