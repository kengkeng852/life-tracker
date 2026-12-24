export type CheckIns = ReadonlyMap<string, ReadonlySet<string>>;

export type Habit = {
  id: string;
  label: string;
  days: readonly number[];
};

// Local Date.getDay() numbers, Sunday through Saturday.
const daily = [0, 1, 2, 3, 4, 5, 6];
export const habits: readonly Habit[] = [
  { id: 'stretch', label: 'Stretch', days: daily },
  { id: 'meditate', label: 'Meditate', days: daily },
  { id: 'read', label: 'Read', days: daily },
  { id: 'code', label: 'Code', days: [1, 2, 3, 4, 5] },
];

export function untilMidnight(now: Date) {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime() - now.getTime();
}

export function weekFor(today: Date, offset: number) {
  const monday = today.getDate() - ((today.getDay() + 6) % 7) + offset * 7;
  const todayKey = localDateKey(today);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), monday + index, 12);
    const key = localDateKey(date);
    return { date, key, isToday: key === todayKey, future: key > todayKey };
  });
}

export function localDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function checkInStatus(checkIns: CheckIns, date: Date, habit: Habit, today: Date) {
  if (!habit.days.includes(date.getDay())) return 'Rest';
  const key = localDateKey(date);
  const todayKey = localDateKey(today);
  if (key > todayKey) return 'Later';
  if (checkIns.get(key)?.has(habit.id)) return 'Done';
  return key === todayKey ? 'Open' : 'Missed';
}

export function summarizeHabitWeek(checkIns: CheckIns, days: ReturnType<typeof weekFor>, habit: Habit, today: Date) {
  let completed = 0;
  let due = 0;

  for (const { date } of days) {
    const status = checkInStatus(checkIns, date, habit, today);
    if (status === 'Rest' || status === 'Later') continue;
    due += 1;
    if (status === 'Done') completed += 1;
  }

  return { completed, due };
}

export function toggleCheckIn(checkIns: CheckIns, date: Date, habit: Habit, today: Date): CheckIns {
  const status = checkInStatus(checkIns, date, habit, today);
  if (status === 'Rest' || status === 'Later') return checkIns;
  return setCheckIn(checkIns, localDateKey(date), habit.id, status !== 'Done');
}

export function setCheckIn(checkIns: CheckIns, dateKey: string, habitId: string, done: boolean): CheckIns {
  if ((checkIns.get(dateKey)?.has(habitId) ?? false) === done) return checkIns;
  const next = new Map(checkIns);
  const habits = new Set(next.get(dateKey));

  if (done) {
    habits.add(habitId);
  } else {
    habits.delete(habitId);
  }

  if (habits.size === 0) {
    next.delete(dateKey);
  } else {
    next.set(dateKey, habits);
  }

  return next;
}
