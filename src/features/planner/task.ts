import { parseLocalDate } from '../../dates/local-date.ts';

export const taskVisibilityLabels = {
  always: 'No end date',
  day: 'End of start day',
  month: 'End of start month',
  year: 'End of start year',
} as const;
export type TaskVisibility = keyof typeof taskVisibilityLabels;
export type TaskDraft = { title: string; dateKey: string; visibility?: TaskVisibility };
export type PlannerTask = Required<TaskDraft> & { id: string; completed: boolean };
export const taskTitleLimit = 120;

export function normalizeTask(values: TaskDraft): { task: Required<TaskDraft> } | { error: string } {
  const title = values.title.trim();
  const dateKey = values.dateKey.trim();
  const visibility = values.visibility ?? 'always';
  if (!title) return { error: 'Enter a task title.' };
  if (title.length > taskTitleLimit) return { error: 'Keep the task title within 120 characters.' };
  if (!parseLocalDate(dateKey)) return { error: 'Enter a valid date in YYYY-MM-DD format.' };
  if (!Object.hasOwn(taskVisibilityLabels, visibility)) return { error: 'Choose how long to show the task.' };
  return { task: { title, dateKey, visibility } };
}
