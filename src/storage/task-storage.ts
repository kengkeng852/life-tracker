import { parseLocalDate } from '../dates/local-date.ts';
import { type PlannerTask, type TaskDraft, normalizeChecklist, normalizeTask, oneTimeConversionError } from '../features/planner/task.ts';
import { type PlannerDatabase, newPlannerId, preparePlannerTable } from './planner-database.ts';

type TaskRow = Omit<PlannerTask, 'completed'> & { completed: number };

// All statements using this expression bind the selected date as the first parameter.
const visiblePeriod = `
  CASE visibility
    WHEN 'day' THEN task.date_key = ?1
    WHEN 'month' THEN substr(task.date_key, 1, 7) = substr(?1, 1, 7)
    WHEN 'year' THEN substr(task.date_key, 1, 4) = substr(?1, 1, 4)
    ELSE 1
  END
`;

async function migrateTaskSchema(db: PlannerDatabase) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(planner_tasks)');
  if (!columns.some(({ name }) => name === 'completed_on')) {
    await db.execAsync('ALTER TABLE planner_tasks ADD COLUMN completed_on TEXT');
  }
  if (!columns.some(({ name }) => name === 'visibility')) {
    await db.execAsync("ALTER TABLE planner_tasks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'always' CHECK (visibility IN ('always', 'day', 'month', 'year'))");
  }
  if (!columns.some(({ name }) => name === 'weekday_mask')) {
    await db.execAsync('ALTER TABLE planner_tasks ADD COLUMN weekday_mask INTEGER NOT NULL DEFAULT 0 CHECK (weekday_mask BETWEEN 0 AND 127)');
  }
  // The previous schema only recorded whether the task was completed on its scheduled day.
  await db.runAsync('UPDATE planner_tasks SET completed_on = date_key, completed = 0 WHERE completed = 1');
  await db.execAsync(`
    CREATE TRIGGER IF NOT EXISTS planner_tasks_start_repeating
    AFTER UPDATE OF weekday_mask ON planner_tasks
    WHEN old.weekday_mask = 0 AND new.weekday_mask <> 0 AND old.completed_on IS NOT NULL
    BEGIN
      INSERT INTO planner_task_occurrences (task_id, date_key) VALUES (old.id, old.completed_on);
      UPDATE planner_tasks SET completed_on = NULL WHERE id = old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS planner_tasks_stop_repeating
    AFTER UPDATE OF weekday_mask ON planner_tasks
    WHEN old.weekday_mask <> 0 AND new.weekday_mask = 0
    BEGIN
      SELECT CASE WHEN (SELECT count(*) FROM planner_task_occurrences WHERE task_id = old.id) > 1
        THEN raise(ABORT, '${oneTimeConversionError}') END;
      UPDATE planner_tasks
        SET completed_on = (SELECT max(date_key) FROM planner_task_occurrences WHERE task_id = old.id)
        WHERE id = old.id;
      DELETE FROM planner_task_occurrences WHERE task_id = old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS planner_tasks_delete_occurrences
    AFTER DELETE ON planner_tasks
    BEGIN
      DELETE FROM planner_task_occurrences WHERE task_id = old.id;
    END;
  `);
}

export function createTaskStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS planner_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      date_key TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      completed_on TEXT,
      visibility TEXT NOT NULL DEFAULT 'always' CHECK (visibility IN ('always', 'day', 'month', 'year')),
      weekday_mask INTEGER NOT NULL DEFAULT 0 CHECK (weekday_mask BETWEEN 0 AND 127)
    );
    CREATE INDEX IF NOT EXISTS planner_tasks_by_day ON planner_tasks (date_key);
    CREATE TABLE IF NOT EXISTS planner_task_occurrences (
      task_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      PRIMARY KEY (task_id, date_key)
    );
  `, migrateTaskSchema);

  return {
    prepareDatabase: database,
    async list(dateKey: string) {
      const date = parseLocalDate(dateKey);
      if (!date) return [];
      const db = await database();
      const rows = await db.getAllAsync<TaskRow>(`
        SELECT task.id, task.title, task.date_key AS dateKey, task.visibility, task.weekday_mask AS weekdayMask,
          coalesce(task.completed_on = ?1, 0) OR occurrence.task_id IS NOT NULL AS completed
        FROM planner_tasks AS task
        LEFT JOIN planner_task_occurrences AS occurrence ON occurrence.task_id = task.id AND occurrence.date_key = ?1
        WHERE occurrence.task_id IS NOT NULL OR task.completed_on = ?1 OR (
          task.date_key <= ?1 AND (task.completed_on IS NULL OR task.completed_on > ?1)
          AND (task.weekday_mask = 0 OR (task.weekday_mask & ?2) <> 0)
          AND (${visiblePeriod})
        )
        ORDER BY task.rowid
      `, dateKey, 1 << date.getDay());
      return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }));
    },
    async listAll() {
      const db = await database();
      const rows = await db.getAllAsync<TaskRow>(`
        SELECT id, title, date_key AS dateKey, visibility, weekday_mask AS weekdayMask, completed_on IS NOT NULL AS completed
        FROM planner_tasks ORDER BY date_key DESC, rowid DESC
      `);
      return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async save(id: string, values: TaskDraft, isNew: boolean) {
      const result = normalizeTask(values);
      if ('error' in result) throw new RangeError(result.error);
      const { title, dateKey, visibility, weekdayMask } = result.task;
      const db = await database();
      if (isNew) {
        await db.runAsync(`
          INSERT INTO planner_tasks (id, title, date_key, visibility, weekday_mask) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET title = excluded.title, date_key = excluded.date_key,
            visibility = excluded.visibility, weekday_mask = excluded.weekday_mask,
            completed_on = max(planner_tasks.completed_on, excluded.date_key)
        `, id, title, dateKey, visibility, weekdayMask);
      } else {
        const { changes } = await db.runAsync(`
          UPDATE planner_tasks SET title = ?, date_key = ?, visibility = ?, weekday_mask = ?, completed_on = max(completed_on, ?)
          WHERE id = ?
        `, title, dateKey, visibility, weekdayMask, dateKey, id);
        if (!changes) throw new Error('Task is unavailable.');
      }
    },
    async saveChecklist(id: string, values: TaskDraft) {
      const result = normalizeChecklist(values);
      if ('error' in result) throw new RangeError(result.error);
      const { dateKey, visibility, weekdayMask } = result.task;
      const db = await database();
      await db.runAsync(`
        INSERT INTO planner_tasks (id, title, date_key, visibility, weekday_mask)
        SELECT ?1 || ':' || item.key, item.value, ?2, ?3, ?4 FROM json_each(?5) AS item WHERE 1
        ON CONFLICT (id) DO NOTHING
      `, id, dateKey, visibility, weekdayMask, JSON.stringify(result.titles));
    },
    async setCompleted(id: string, dateKey: string, completed: boolean, recurring = false) {
      const date = parseLocalDate(dateKey);
      if (!date) throw new RangeError('Invalid completion date.');
      const db = await database();
      if (recurring) {
        if (completed) {
          await db.runAsync(`
            INSERT INTO planner_task_occurrences (task_id, date_key)
            SELECT task.id, ?1 FROM planner_tasks AS task WHERE task.id = ?3 AND task.date_key <= ?1
              AND (weekday_mask & ?2) <> 0 AND (${visiblePeriod})
            ON CONFLICT (task_id, date_key) DO NOTHING
          `, dateKey, 1 << date.getDay(), id);
        } else {
          await db.runAsync('DELETE FROM planner_task_occurrences WHERE task_id = ? AND date_key = ?', id, dateKey);
        }
      } else if (completed) {
        await db.runAsync(
          'UPDATE planner_tasks SET completed_on = ? WHERE id = ? AND date_key <= ? AND weekday_mask = 0 AND (completed_on IS NULL OR completed_on >= ?)',
          dateKey, id, dateKey, dateKey);
      } else {
        await db.runAsync('UPDATE planner_tasks SET completed_on = NULL WHERE id = ? AND weekday_mask = 0 AND completed_on = ?', id, dateKey);
      }
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync('DELETE FROM planner_tasks WHERE id = ?', id);
    },
  };
}
