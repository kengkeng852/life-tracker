import { parseLocalDate } from '../../dates/local-date.ts';

export type TaskDraft = { title: string; dateKey: string };
export type PlannerTask = TaskDraft & { id: string; completed: boolean };
export const taskTitleLimit = 120;

export function normalizeTask(values: TaskDraft): { task: TaskDraft } | { error: string } {
  const title = values.title.trim();
  const dateKey = values.dateKey.trim();
  if (!title) return { error: 'Enter a task title.' };
  if (title.length > taskTitleLimit) return { error: 'Keep the task title within 120 characters.' };
  if (!parseLocalDate(dateKey)) return { error: 'Enter a valid date in YYYY-MM-DD format.' };
  return { task: { title, dateKey } };
}
