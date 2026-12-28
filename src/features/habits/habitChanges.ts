import { allWeekdays, localDateKey, weekFor } from './checkIns.ts';
import { liftingId } from './lifting.ts';
import { isQuantityAmount, isQuantityUnit, type QuantityDraft } from './quantity.ts';

export type HabitDraft = { label: string; weekdayMask: number; quantity?: QuantityDraft };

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

export const habitTypeError = 'Habit type and quantity unit are set when the habit is created.';
export function validateHabitDraft({ label, weekdayMask, quantity }: HabitDraft) {
  if (!label.trim()) return 'Enter a habit name.';
  if (label.trim().length > habitNameLimit) return 'Use 36 characters or fewer.';
  if (habitNameKey(label) === liftingId) return 'Lifting is reserved.';
  if (!Number.isInteger(weekdayMask) || weekdayMask < 1 || weekdayMask > allWeekdays) {
    return 'Choose at least one weekday.';
  }
  if (quantity && !isQuantityUnit(quantity.unit)) return 'Enter a unit of 20 characters or fewer.';
  if (quantity && (!isQuantityAmount(quantity.target) || !isQuantityAmount(quantity.increment))) {
    return 'Enter a target and increment from 0.001 to 999999.999, up to three decimal places.';
  }
}

export function habitScheduleStart(today: Date, creating: boolean) {
  return creating ? localDateKey(today) : weekFor(today, 1)[0].key;
}
