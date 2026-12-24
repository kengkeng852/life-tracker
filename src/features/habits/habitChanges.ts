import { allWeekdays, localDateKey, weekFor } from './checkIns.ts';
import { liftingId } from './lifting.ts';

export type HabitDraft = { label: string; weekdayMask: number };

export type HabitChange = HabitDraft & {
  id: string;
  creating: boolean;
  from: string;
};

export type HabitLifecycleChange =
  | { action: 'archive' | 'restore'; id: string }
  | { action: 'delete'; id: string; confirmedCheckIns: number };

export const liftingManagementError = 'Lifting sessions are managed separately.';
export const archiveBeforeDeleteError = 'Archive this habit before deleting it.';
export const checkInsChangedError = 'The saved check-ins changed. Review the new count before deleting.';

export const habitNameLimit = 36;

export function habitNameKey(label: string) {
  return label.trim().normalize('NFC').toLowerCase();
}

export function validateHabitDraft({ label, weekdayMask }: HabitDraft) {
  if (!label.trim()) return 'Enter a habit name.';
  if (label.trim().length > habitNameLimit) return 'Use 36 characters or fewer.';
  if (habitNameKey(label) === liftingId) return 'Lifting is reserved.';
  if (!Number.isInteger(weekdayMask) || weekdayMask < 1 || weekdayMask > allWeekdays) {
    return 'Choose at least one weekday.';
  }
}

export function habitScheduleStart(today: Date, creating: boolean) {
  return creating ? localDateKey(today) : weekFor(today, 1)[0].key;
}
