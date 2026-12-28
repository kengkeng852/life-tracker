import { shiftLocalDay } from '../../dates/local-date.ts';
import { type CheckIns, type Habit, checkInStatus, localDateKey } from './checkIns.ts';

export function monthStart(date: Date, offset = 0) {
  const start = new Date(date);
  start.setHours(12, 0, 0, 0);
  start.setMonth(start.getMonth() + offset, 1);
  return start;
}

type DayStatus = 'Done' | 'Open' | 'Missed' | 'Upcoming' | 'Archived check-in' | 'Logged outside schedule';
type DayHabit = { id: string; label: string; status: DayStatus };

export function summarizeHabitMonth(checkIns: CheckIns, habits: readonly Habit[], month: Date, today: Date) {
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
      const { id, label, archived } = habit;
      const status = checkInStatus(checkIns, date, habit, today);
      if (archived || status === 'Rest') {
        // Archive state has no effective date. Preserve known history without inferring missed days.
        if (recorded?.has(id)) entries.push({ id, label, status: archived ? 'Archived check-in' : 'Logged outside schedule' });
        continue;
      }

      entries.push({ id, label, status: status === 'Later' ? 'Upcoming' : status });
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
