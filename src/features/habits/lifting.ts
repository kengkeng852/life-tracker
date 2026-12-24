import { type CheckIns, localDateKey, type weekFor } from './checkIns.ts';

export const liftingId = 'lifting';
export const weeklyLiftingGoal = 3;

export function hasLifted(checkIns: CheckIns, date: Date) {
  return checkIns.get(localDateKey(date))?.has(liftingId) ?? false;
}

export function liftingWeek(checkIns: CheckIns, days: ReturnType<typeof weekFor>) {
  const sessions = days.map((day) => ({
    ...day,
    status: !day.future && hasLifted(checkIns, day.date) ? 'Completed' as const : 'Rest' as const,
  }));
  const completed = sessions.filter(({ status }) => status === 'Completed').length;
  return { sessions, completed };
}
