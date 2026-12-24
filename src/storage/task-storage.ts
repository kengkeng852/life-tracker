import { parseLocalDate } from '../dates/local-date.ts';
import { type PlannerTask, type TaskDraft, normalizeTask } from '../features/planner/task.ts';
import { type PlannerDatabase, newPlannerId, preparePlannerTable } from './planner-database.ts';

type TaskRow = Omit<PlannerTask, 'completed'> & { completed: number };

async function migrateTaskSchema(db: PlannerDatabase) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(planner_tasks)');
  if (!columns.some(({ name }) => name === 'completed_on')) {
    await db.execAsync('ALTER TABLE planner_tasks ADD COLUMN completed_on TEXT');
  }
  if (!columns.some(({ name }) => name === 'visibility')) {
    await db.execAsync("ALTER TABLE planner_tasks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'always' CHECK (visibility IN ('always', 'day', 'month', 'year'))");
  }
  // The previous schema only recorded whether the task was completed on its scheduled day.
  await db.runAsync('UPDATE planner_tasks SET completed_on = date_key, completed = 0 WHERE completed = 1');
}

export function createTaskStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS planner_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      date_key TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      completed_on TEXT,
      visibility TEXT NOT NULL DEFAULT 'always' CHECK (visibility IN ('always', 'day', 'month', 'year'))
    );
    CREATE INDEX IF NOT EXISTS planner_tasks_by_day ON planner_tasks (date_key);
  `, migrateTaskSchema);

  return {
    async list(dateKey: string) {
      const db = await database();
      const rows = await db.getAllAsync<TaskRow>(`
        SELECT id, title, date_key AS dateKey, visibility, coalesce(completed_on = ?1, 0) AS completed
        FROM planner_tasks
        WHERE date_key <= ?1 AND (
          completed_on = ?1 OR (
            (completed_on IS NULL OR completed_on > ?1)
            AND CASE visibility
              WHEN 'day' THEN date_key = ?1
              WHEN 'month' THEN substr(date_key, 1, 7) = substr(?1, 1, 7)
              WHEN 'year' THEN substr(date_key, 1, 4) = substr(?1, 1, 4)
              ELSE 1
            END
          )
        )
        ORDER BY rowid
      `, dateKey);
      return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }));
    },
    async listAll() {
      const db = await database();
      const rows = await db.getAllAsync<TaskRow>(
        'SELECT id, title, date_key AS dateKey, visibility, completed_on IS NOT NULL AS completed FROM planner_tasks ORDER BY date_key DESC, rowid DESC',
      );
      return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async save(id: string, values: TaskDraft, isNew: boolean) {
      const result = normalizeTask(values);
      if ('error' in result) throw new RangeError(result.error);
      const { title, dateKey, visibility } = result.task;
      const db = await database();
      if (isNew) {
        await db.runAsync(`
          INSERT INTO planner_tasks (id, title, date_key, visibility) VALUES (?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET title = excluded.title, date_key = excluded.date_key, visibility = excluded.visibility,
            completed_on = max(planner_tasks.completed_on, excluded.date_key)
        `, id, title, dateKey, visibility);
      } else {
        const { changes } = await db.runAsync(
          'UPDATE planner_tasks SET title = ?, date_key = ?, visibility = ?, completed_on = max(completed_on, ?) WHERE id = ?',
          title, dateKey, visibility, dateKey, id);
        if (!changes) throw new Error('Task is unavailable.');
      }
    },
    async setCompleted(id: string, dateKey: string, completed: boolean) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Invalid completion date.');
      const db = await database();
      if (completed) {
        await db.runAsync(
          'UPDATE planner_tasks SET completed_on = ? WHERE id = ? AND date_key <= ? AND (completed_on IS NULL OR completed_on >= ?)',
          dateKey, id, dateKey, dateKey);
      } else {
        await db.runAsync('UPDATE planner_tasks SET completed_on = NULL WHERE id = ? AND completed_on = ?', id, dateKey);
      }
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync('DELETE FROM planner_tasks WHERE id = ?', id);
    },
  };
}
