import type { TaskVisibility } from '../features/planner/task.ts';
import type { PlannerDatabase } from './planner-database.ts';

export type BackupV1 = {
  version: 1;
  habits: {
    habits: { id: string; label: string; name_key: string; archived: number }[];
    schedules: { habit_id: string; effective_from: string; weekday_mask: number }[];
    checkIns: { date_key: string; habit_id: string }[];
  };
  planner: {
    tasks: {
      id: string;
      title: string;
      date_key: string;
      completed: number;
      completed_on: string | null;
      visibility: TaskVisibility;
      weekday_mask: number;
    }[];
    taskOccurrences: { task_id: string; date_key: string }[];
    appointments: { id: string; title: string; date_key: string; time: string }[];
  };
};

type SnapshotDatabase = Pick<PlannerDatabase, 'getAllAsync'>;

export async function readHabitBackup(db: SnapshotDatabase): Promise<BackupV1['habits']> {
  // A single statement reads all tables from the same SQLite snapshot.
  const [row] = await db.getAllAsync<{ habits: string; schedules: string; checkIns: string }>(`
    SELECT
      (SELECT json_group_array(json_object(
        'id', id, 'label', label, 'name_key', name_key, 'archived', archived
      ) ORDER BY rowid) FROM habits) AS habits,
      (SELECT json_group_array(json_object(
        'habit_id', habit_id, 'effective_from', effective_from, 'weekday_mask', weekday_mask
      ) ORDER BY habit_id, effective_from) FROM habit_schedules) AS schedules,
      (SELECT json_group_array(json_object(
        'date_key', date_key, 'habit_id', habit_id
      ) ORDER BY date_key, habit_id) FROM habit_check_ins) AS checkIns
  `);
  return { habits: JSON.parse(row.habits), schedules: JSON.parse(row.schedules), checkIns: JSON.parse(row.checkIns) };
}

async function readPlannerBackup(db: SnapshotDatabase): Promise<BackupV1['planner']> {
  const [row] = await db.getAllAsync<{ tasks: string; taskOccurrences: string; appointments: string }>(`
    SELECT
      (SELECT json_group_array(json_object(
        'id', id, 'title', title, 'date_key', date_key, 'completed', completed,
        'completed_on', completed_on, 'visibility', visibility, 'weekday_mask', weekday_mask
      ) ORDER BY rowid) FROM planner_tasks) AS tasks,
      (SELECT json_group_array(json_object(
        'task_id', task_id, 'date_key', date_key
      ) ORDER BY task_id, date_key) FROM planner_task_occurrences) AS taskOccurrences,
      (SELECT json_group_array(json_object(
        'id', id, 'title', title, 'date_key', date_key, 'time', time
      ) ORDER BY id) FROM planner_appointments) AS appointments
  `);
  return {
    tasks: JSON.parse(row.tasks),
    taskOccurrences: JSON.parse(row.taskOccurrences),
    appointments: JSON.parse(row.appointments),
  };
}

export async function exportBackup(
  habits: { readBackup: () => Promise<BackupV1['habits']> },
  tasks: { prepareDatabase: () => Promise<SnapshotDatabase> },
  appointments: { prepareDatabase: () => Promise<SnapshotDatabase> },
): Promise<string> {
  const habitSnapshot = await habits.readBackup();
  const plannerDb = await tasks.prepareDatabase();
  await appointments.prepareDatabase();
  const plannerSnapshot = await readPlannerBackup(plannerDb);
  const backup: BackupV1 = { version: 1, habits: habitSnapshot, planner: plannerSnapshot };
  return JSON.stringify(backup);
}
