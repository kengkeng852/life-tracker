import { type PlannerTask, type TaskDraft, normalizeTask } from '../features/planner/task.ts';
import { type PlannerDatabase, newPlannerId, preparePlannerTable } from './planner-database.ts';

type TaskRow = Omit<PlannerTask, 'completed'> & { completed: number };

export function createTaskStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS planner_tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      date_key TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS planner_tasks_by_day ON planner_tasks (date_key);
  `);

  return {
    async list(dateKey: string) {
      const db = await database();
      const rows = await db.getAllAsync<TaskRow>(`
        SELECT id, title, date_key AS dateKey, completed
        FROM planner_tasks WHERE date_key = ? ORDER BY rowid
      `, dateKey);
      return rows.map((row) => ({ ...row, completed: Boolean(row.completed) }));
    },
    async newId() {
      return newPlannerId(await database());
    },
    async save(id: string, values: TaskDraft, isNew: boolean) {
      const result = normalizeTask(values);
      if ('error' in result) throw new RangeError(result.error);
      const { title, dateKey } = result.task;
      const db = await database();
      if (isNew) {
        await db.runAsync(`
          INSERT INTO planner_tasks (id, title, date_key) VALUES (?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET title = excluded.title, date_key = excluded.date_key
        `, id, title, dateKey);
      } else {
        const { changes } = await db.runAsync('UPDATE planner_tasks SET title = ?, date_key = ? WHERE id = ?', title, dateKey, id);
        if (!changes) throw new Error('Task is unavailable.');
      }
    },
    async setCompleted(id: string, completed: boolean) {
      const db = await database();
      await db.runAsync('UPDATE planner_tasks SET completed = ? WHERE id = ?', Number(completed), id);
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync('DELETE FROM planner_tasks WHERE id = ?', id);
    },
  };
}
