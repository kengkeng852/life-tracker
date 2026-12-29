import { type CheckIns, type Habit, type HabitSchedule, presetHabits } from '../features/habits/checkIns.ts';
import { parseLocalDate } from '../dates/local-date.ts';
import {
  archiveBeforeDeleteError, checkInsChangedError, type HabitChange, type HabitLifecycleChange, habitNameKey, habitTypeError,
  liftingManagementError, validateHabitDraft,
} from '../features/habits/habitChanges.ts';
import { liftingId } from '../features/habits/lifting.ts';
import {
  isQuantityEntry, quantityMaximum, type QuantityEntries, type QuantityEntry,
} from '../features/habits/quantity.ts';
import { assertPristineHabitsBeforeMigration, type HabitBackup, readHabitBackup } from './backup.ts';

export type CheckInChange = {
  dateKey: string;
  habitId: string;
  done: boolean;
};

export type QuantityChange = {
  dateKey: string;
  habitId: string;
  expectedRevision: string | null;
  entry: QuantityEntry;
};

export type HabitData = { checkIns: CheckIns; habits: readonly Habit[]; quantityEntries?: QuantityEntries };

type CheckInConflict = { conflict: HabitData };

export type CheckInStorage = {
  load: () => Promise<HabitData>;
  save: (change: CheckInChange) => Promise<void | CheckInConflict>;
  saveQuantity: (change: QuantityChange) => Promise<void | CheckInConflict>;
  saveHabit: (change: HabitChange) => Promise<readonly Habit[]>;
  changeHabitLifecycle: (change: HabitLifecycleChange) => Promise<{ data: HabitData; error?: string }>;
};

type CheckInDayRow = { date_key: string; habit_ids: string };
type HabitRow = {
  id: string; label: string; archived: number; effective_from: string; weekday_mask: number;
  quantity_unit: string | null; quantity_increment: number | null; target: number | null;
};
type QuantityRow = {
  date_key: string; habit_id: string; amount: number; previous_amount: number | null; revision: string;
};
type BindValue = string | number | null;
type CheckInDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string, ...params: BindValue[]) => Promise<Row[]>;
  runAsync: (sql: string, ...params: BindValue[]) => Promise<unknown>;
  withTransactionAsync: (work: () => Promise<void>) => Promise<void>;
};

async function migrate(db: CheckInDatabase) {
  await db.withTransactionAsync(async () => {
    const [{ user_version }] = await db.getAllAsync<{ user_version: number }>('PRAGMA user_version');
    if (user_version < 1) await createHabitTables(db);
    if (user_version < 2) {
      await db.execAsync(`
        ALTER TABLE habits ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
        PRAGMA user_version = 2;
      `);
    }
    if (user_version < 3) {
      await db.execAsync(`
        ALTER TABLE habits ADD COLUMN quantity_unit TEXT DEFAULT NULL;
        ALTER TABLE habits ADD COLUMN quantity_increment INTEGER CHECK (quantity_increment BETWEEN 1 AND ${quantityMaximum});
        ALTER TABLE habit_schedules ADD COLUMN target INTEGER CHECK (target BETWEEN 1 AND ${quantityMaximum});
        CREATE TABLE habit_quantity_entries (
          date_key TEXT NOT NULL,
          habit_id TEXT NOT NULL REFERENCES habits(id),
          amount INTEGER NOT NULL CHECK (amount BETWEEN 0 AND ${quantityMaximum}),
          previous_amount INTEGER CHECK (previous_amount >= 0 AND previous_amount < amount),
          revision TEXT NOT NULL,
          PRIMARY KEY (date_key, habit_id)
        );
        PRAGMA user_version = 3;
      `);
    }
  });
}

async function createHabitTables(db: CheckInDatabase) {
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
}

async function readHabits(db: CheckInDatabase): Promise<readonly Habit[]> {
  const rows = await db.getAllAsync<HabitRow>(`
    SELECT h.id, h.label, h.archived, h.quantity_unit, h.quantity_increment,
      s.effective_from, s.weekday_mask, s.target
    FROM habits AS h
    JOIN habit_schedules AS s ON s.habit_id = h.id
    WHERE h.id <> ?
    ORDER BY h.rowid, s.effective_from
  `, liftingId);
  const habits = new Map<string, Habit & { schedule: HabitSchedule[] }>();
  for (const row of rows) {
    let habit = habits.get(row.id);
    if (!habit) {
      habit = { id: row.id, label: row.label, archived: Boolean(row.archived), schedule: [] };
      if (row.quantity_unit !== null && row.quantity_increment !== null) {
        habit.quantity = { unit: row.quantity_unit, increment: row.quantity_increment };
      }
      habits.set(row.id, habit);
    }
    const schedule: HabitSchedule = { from: row.effective_from, weekdayMask: row.weekday_mask };
    if (row.target !== null) schedule.target = row.target;
    habit.schedule.push(schedule);
  }
  return [...habits.values()];
}

async function readHabitData(db: CheckInDatabase): Promise<HabitData> {
  const rows = await db.getAllAsync<CheckInDayRow>(`
    SELECT date_key, json_group_array(habit_id) AS habit_ids FROM habit_check_ins GROUP BY date_key
  `);
  const checkIns = new Map(rows.map(({ date_key, habit_ids }) => [date_key, new Set(JSON.parse(habit_ids) as string[])]));
  const quantityRows = await db.getAllAsync<QuantityRow>(`
    SELECT date_key, habit_id, amount, previous_amount, revision FROM habit_quantity_entries
  `);
  const quantityEntries = new Map<string, Map<string, QuantityEntry>>();
  for (const { date_key, habit_id, amount, previous_amount, revision } of quantityRows) {
    let day = quantityEntries.get(date_key);
    if (!day) {
      day = new Map();
      quantityEntries.set(date_key, day);
    }
    day.set(habit_id, { amount, previousAmount: previous_amount, revision });
  }
  const habits = await readHabits(db);
  return quantityEntries.size ? { checkIns, habits, quantityEntries } : { checkIns, habits };
}

async function writeCheckIn(db: CheckInDatabase, { dateKey, habitId, done }: CheckInChange) {
  if (done) {
    await db.runAsync(`
      INSERT INTO habit_check_ins (date_key, habit_id) VALUES (?, ?)
      ON CONFLICT (date_key, habit_id) DO NOTHING
    `, dateKey, habitId);
  } else {
    await db.runAsync('DELETE FROM habit_check_ins WHERE date_key = ? AND habit_id = ?', dateKey, habitId);
  }
}

async function applyHabitLifecycleChange(db: CheckInDatabase, change: HabitLifecycleChange) {
  const { id, action } = change;
  if (id === liftingId) return liftingManagementError;
  const [habit] = await db.getAllAsync<{ archived: number }>('SELECT archived FROM habits WHERE id = ?', id);
  if (action !== 'delete') {
    if (!habit) return 'This habit is no longer available.';
    const archived = Number(action === 'archive');
    if (habit.archived !== archived) await db.runAsync('UPDATE habits SET archived = ? WHERE id = ?', archived, id);
    return;
  }
  // An absent row may mean an earlier identical delete already committed.
  if (!habit) return;
  if (!habit.archived) return archiveBeforeDeleteError;
  const [{ count }] = await db.getAllAsync<{ count: number }>(`
    SELECT
      (SELECT COUNT(*) FROM habit_check_ins WHERE habit_id = ?) +
      (SELECT COUNT(*) FROM habit_quantity_entries WHERE habit_id = ? AND amount > 0) AS count
  `, id, id);
  if (count !== change.confirmedCheckIns) return checkInsChangedError;
  await db.runAsync('DELETE FROM habit_check_ins WHERE habit_id = ?', id);
  await db.runAsync('DELETE FROM habit_quantity_entries WHERE habit_id = ?', id);
  await db.runAsync('DELETE FROM habit_schedules WHERE habit_id = ?', id);
  await db.runAsync('DELETE FROM habits WHERE id = ?', id);
}

async function applyQuantityChange(db: CheckInDatabase, { dateKey, habitId, expectedRevision, entry }: QuantityChange) {
  const day = parseLocalDate(dateKey);
  if (!day || !isQuantityEntry(entry)) throw new RangeError('Invalid habit quantity entry.');
  const [habit] = await db.getAllAsync<{ quantity_increment: number; weekday_mask: number }>(`
    SELECT h.quantity_increment, s.weekday_mask
    FROM habits h JOIN habit_schedules s ON s.habit_id = h.id
    WHERE h.id = ? AND h.archived = 0 AND h.quantity_unit IS NOT NULL
      AND s.effective_from <= ?
    ORDER BY s.effective_from DESC LIMIT 1
  `, habitId, dateKey);
  if (!habit || !(habit.weekday_mask & (1 << day.getDay()))) return false;
  const [current] = await db.getAllAsync<QuantityRow>(`
    SELECT amount, previous_amount, revision FROM habit_quantity_entries WHERE date_key = ? AND habit_id = ?
  `, dateKey, habitId);
  if (current?.revision === entry.revision) {
    return current.amount === entry.amount && current.previous_amount === entry.previousAmount;
  }
  if ((current?.revision ?? null) !== expectedRevision) return false;

  if (entry.previousAmount === null) {
    if (current?.previous_amount !== entry.amount) return false;
  } else if (entry.previousAmount !== (current?.amount ?? 0) || entry.amount - entry.previousAmount !== habit.quantity_increment) {
    return false;
  }
  // Keep the revision even when undo returns to zero, so a delayed retry cannot recreate a later-undone add.
  await db.runAsync(`
    INSERT INTO habit_quantity_entries (date_key, habit_id, amount, previous_amount, revision)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (date_key, habit_id) DO UPDATE SET
      amount = excluded.amount, previous_amount = excluded.previous_amount, revision = excluded.revision
  `, dateKey, habitId, entry.amount, entry.previousAmount, entry.revision);
  return true;
}

export function createCheckInStorage(openDatabase: () => Promise<CheckInDatabase>): CheckInStorage & {
  habitsForReminders: () => Promise<readonly Habit[]>;
  completedLifting: (dateKey: string, sourceDateKey?: string) => Promise<ReadonlySet<string>>;
  liftingHistory: () => Promise<string[]>;
  readBackup: () => Promise<HabitBackup>;
  withDataDatabase: <Result>(work: (db: CheckInDatabase) => Promise<Result>) => Promise<Result>;
  withRestoreDatabase: (work: (db: CheckInDatabase) => Promise<void>) => Promise<void>;
} {
  let database: CheckInDatabase | undefined;
  let migrated = false;
  let queue: Promise<unknown> = Promise.resolve();

  function withDatabase<Result>(work: (db: CheckInDatabase) => Promise<Result>, beforeMigration?: (db: CheckInDatabase) => Promise<void>) {
    // Expo transactions also include other work on the same connection. Queue all reads and writes.
    const result = queue.catch(() => {}).then(async () => {
      database ??= await openDatabase();
      if (!migrated) {
        await beforeMigration?.(database);
        try {
          await migrate(database);
        } catch (error) {
          database = undefined;
          throw error;
        }
        migrated = true;
      }
      return work(database);
    });
    queue = result;
    return result;
  }

  return {
    habitsForReminders: () => withDatabase(readHabits),
    readBackup: () => withDatabase((db) => readHabitBackup(db)),
    withDataDatabase: (work) => withDatabase(work),
    withRestoreDatabase: (work) => withDatabase(work, assertPristineHabitsBeforeMigration),
    load: () => withDatabase(readHabitData),
    completedLifting: (dateKey, sourceDateKey = dateKey) => withDatabase(async (db) => {
      const rows = await db.getAllAsync<Pick<CheckInDayRow, 'date_key'>>(`
        SELECT date_key FROM habit_check_ins WHERE date_key IN (?, ?) AND habit_id = ?
      `, dateKey, sourceDateKey, liftingId);
      return new Set(rows.map(({ date_key }) => date_key));
    }),
    liftingHistory: () => withDatabase(async (db) => {
      const rows = await db.getAllAsync<Pick<CheckInDayRow, 'date_key'>>(
        'SELECT date_key FROM habit_check_ins WHERE habit_id = ?', liftingId);
      return rows.map(({ date_key }) => date_key);
    }),
    save: (change) => withDatabase(async (db) => {
      if (change.habitId === liftingId) return writeCheckIn(db, change);

      let rejection: CheckInConflict | undefined;
      await db.withTransactionAsync(async () => {
        const [active] = await db.getAllAsync<{ id: string }>(
          'SELECT id FROM habits WHERE id = ? AND archived = 0 AND quantity_unit IS NULL', change.habitId);
        if (active) await writeCheckIn(db, change);
        else rejection = { conflict: await readHabitData(db) };
      });
      return rejection;
    }),
    saveQuantity: (change) => withDatabase(async (db) => {
      let rejection: CheckInConflict | undefined;
      await db.withTransactionAsync(async () => {
        if (!await applyQuantityChange(db, change)) rejection = { conflict: await readHabitData(db) };
      });
      return rejection;
    }),
    saveHabit: (change) => withDatabase(async (db) => {
      const error = validateHabitDraft(change);
      if (error) throw new Error(error);
      const { id, creating, from, weekdayMask, quantity } = change;
      if (id === liftingId) throw new Error(liftingManagementError);
      const label = change.label.trim();
      const nameKey = habitNameKey(label);
      let habits: readonly Habit[] = [];

      await db.withTransactionAsync(async () => {
        if (creating) {
          // Retrying an acknowledged-late insert uses the same ID and starting date.
          await db.runAsync(`
            INSERT INTO habits (id, label, name_key, quantity_unit, quantity_increment) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING
          `, id, label, nameKey, quantity?.unit.trim() ?? null, quantity?.increment ?? null);
        }
        const [habit] = await db.getAllAsync<{ archived: number; quantity_unit: string | null }>(
          'SELECT archived, quantity_unit FROM habits WHERE id = ?', id);
        if (!habit || habit.archived) throw new Error('This habit cannot be edited.');
        if (habit.quantity_unit !== (quantity?.unit.trim() ?? null)) throw new Error(habitTypeError);
        if (!creating) await db.runAsync(
          'UPDATE habits SET label = ?, name_key = ?, quantity_increment = ? WHERE id = ?', label, nameKey, quantity?.increment ?? null, id);

        const [current] = await db.getAllAsync<{ weekday_mask: number; target: number | null }>(`
          SELECT weekday_mask, target FROM habit_schedules
          WHERE habit_id = ? AND effective_from <= ?
          ORDER BY effective_from DESC LIMIT 1
        `, id, from);
        const target = quantity?.target ?? null;
        if (current?.weekday_mask !== weekdayMask || current.target !== target) {
          await db.runAsync(`
            INSERT INTO habit_schedules (habit_id, effective_from, weekday_mask, target)
            VALUES ((SELECT id FROM habits WHERE id = ?), ?, ?, ?)
            ON CONFLICT (habit_id, effective_from) DO UPDATE SET weekday_mask = excluded.weekday_mask, target = excluded.target
          `, id, from, weekdayMask, target);
        }
        habits = await readHabits(db);
      });
      return habits;
    }),
    changeHabitLifecycle: (change) => withDatabase(async (db) => {
      let result!: { data: HabitData; error?: string };
      await db.withTransactionAsync(async () => {
        const error = await applyHabitLifecycleChange(db, change);
        result = { data: await readHabitData(db), error };
      });
      return result;
    }),
  };
}
