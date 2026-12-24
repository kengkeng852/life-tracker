import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date.ts';

export const taskVisibilityLabels = {
  always: 'No end date',
  day: 'End of start day',
  month: 'End of start month',
  year: 'End of start year',
} as const;
export const taskWeekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const taskWeekdayOrder = [1, 2, 3, 4, 5, 6, 0] as const;
export const officeMorningTasks = ['Pack laptop', 'Fill water bottle', 'Check train times'];
export const workweekMask = 0b0111110;
const periodLength = { always: 0, day: 10, month: 7, year: 4 };

export type TaskVisibility = keyof typeof taskVisibilityLabels;
export type TaskDraft = { title: string; dateKey: string; visibility?: TaskVisibility; weekdayMask?: number };
export type PlannerTask = Required<TaskDraft> & { id: string; completed: boolean };
export const taskTitleLimit = 120;
export const oneTimeConversionError = 'Create a new one-time task to keep earlier completions.';

export function normalizeTask(values: TaskDraft): { task: Required<TaskDraft>; firstDateKey: string } | { error: string } {
  const title = values.title.trim();
  const dateKey = values.dateKey.trim();
  const visibility = values.visibility ?? 'always';
  const weekdayMask = values.weekdayMask ?? 0;
  if (!title) return { error: 'Enter a task title.' };
  if (title.length > taskTitleLimit) return { error: 'Keep the task title within 120 characters.' };
  const date = parseLocalDate(dateKey);
  if (!date) return { error: 'Enter a valid date in YYYY-MM-DD format.' };
  if (!Object.hasOwn(taskVisibilityLabels, visibility)) return { error: 'Choose how long to show the task.' };
  if (!Number.isInteger(weekdayMask) || weekdayMask < 0 || weekdayMask > 127) {
    return { error: 'Choose valid weekdays for the task.' };
  }

  const task = { title, dateKey, visibility, weekdayMask };
  if (!weekdayMask) return { task, firstDateKey: dateKey };

  const offset = taskWeekdays.findIndex((_, index) => (weekdayMask & (1 << ((date.getDay() + index) % 7))) !== 0);
  const firstDateKey = localDateKey(shiftLocalDay(date, offset));
  const limit = periodLength[visibility];
  if (!parseLocalDate(firstDateKey) || firstDateKey.slice(0, limit) !== dateKey.slice(0, limit)) {
    return { error: 'No selected weekday falls in this period. Choose a later end.' };
  }

  return { task, firstDateKey };
}

export function normalizeChecklist(values: TaskDraft) {
  const titles = values.title.split(/\r?\n/).map((title) => title.trim()).filter(Boolean);
  if (!titles.length) return { error: 'Enter one task per line.' };
  if (!values.weekdayMask) return { error: 'Choose at least one repeat day.' };

  const result = normalizeTask({ ...values, title: titles[0] });
  if ('error' in result) return { error: result.error };
  if (titles.some((title) => title.length > taskTitleLimit)) {
    return { error: 'Keep each task title within 120 characters.' };
  }
  return { titles, task: result.task, firstDateKey: result.firstDateKey };
}

export function repeatCaption(weekdayMask: number) {
  return taskWeekdayOrder.filter((day) => weekdayMask & (1 << day)).map((day) => taskWeekdays[day].slice(0, 3)).join(' · ');
}
