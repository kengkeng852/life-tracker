export type CheckIns = ReadonlyMap<string, ReadonlySet<string>>;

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

export function toggleCheckIn(checkIns: CheckIns, dateKey: string, habitId: string): CheckIns {
  const next = new Map(checkIns);
  const habits = new Set(next.get(dateKey));

  if (habits.has(habitId)) {
    habits.delete(habitId);
  } else {
    habits.add(habitId);
  }

  if (habits.size === 0) {
    next.delete(dateKey);
  } else {
    next.set(dateKey, habits);
  }

  return next;
}
