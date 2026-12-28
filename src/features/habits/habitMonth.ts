import { shiftLocalDay } from '../../dates/local-date.ts';
import { type CheckIns, type Habit, checkInStatus, habitScheduleFor, localDateKey } from './checkIns.ts';
import { formatQuantityProgress, type QuantityEntries } from './quantity.ts';

export function monthStart(date: Date, offset = 0) {
  const start = new Date(date);
  start.setHours(12, 0, 0, 0);
  start.setMonth(start.getMonth() + offset, 1);
  return start;
}

type DayStatus = 'Done' | 'Open' | 'Missed' | 'Partial' | 'Upcoming' | 'Archived check-in' | 'Logged outside schedule';
type DayHabit = { id: string; label: string; status: DayStatus; detail?: string };

export function summarizeHabitMonth(checkIns: CheckIns, habits: readonly Habit[], month: Date, today: Date, quantities?: QuantityEntries) {
  const todayKey = localDateKey(today);
  const end = monthStart(month, 1);
  const days = [];
  const totals = { scheduled: 0, due: 0, completed: 0 };

  for (let date = monthStart(month); date < end; date = shiftLocalDay(date, 1)) {
    const key = localDateKey(date);
    const recorded = key <= todayKey ? checkIns.get(key) : undefined;
    const entries: DayHabit[] = [];
    const counts = { scheduled: 0, due: 0, completed: 0 };

    for (const habit of habits) {
      const { id, label, archived, quantity } = habit;
      const status = checkInStatus(checkIns, date, habit, today, quantities);
      const amount = key <= todayKey ? quantities?.get(key)?.get(id)?.amount ?? 0 : 0;
      const details = quantity ? { detail: formatQuantityProgress(amount, habitScheduleFor(habit, key)?.target, quantity.unit) } : {};
      if (archived || status === 'Rest') {
        // Archive state has no effective date. Preserve known history without inferring missed days.
        if (quantity ? amount > 0 : recorded?.has(id)) {
          entries.push({ id, label, status: archived ? 'Archived check-in' : 'Logged outside schedule', ...details });
        }
        continue;
      }

      entries.push({ id, label, status: status === 'Later' ? 'Upcoming' : status, ...details });
      counts.scheduled += 1;
      if (status !== 'Later') counts.due += 1;
      if (status === 'Done') counts.completed += 1;
    }

    totals.scheduled += counts.scheduled;
    totals.due += counts.due;
    totals.completed += counts.completed;
    days.push({ date, key, entries, ...counts });
  }

  return { days, ...totals };
}
