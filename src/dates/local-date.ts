export function untilMidnight(now: Date) {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime() - now.getTime();
}

export function localDateKey(date: Date) {
  return formatDateKey(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatDateKey(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseLocalDate(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key.startsWith('0000')) return null;
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function daysInMonth(year: number, month: number) {
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month + 1, 0);
  return date.getUTCDate();
}

function availableDateKey(year: number, month: number, day: number) {
  const key = formatDateKey(year, month, day);
  return parseLocalDate(key) ? key : null;
}

export function availableLocalDays(year: number, month: number) {
  return Array.from({ length: daysInMonth(year, month) }, (_, index) => index + 1)
    .filter((day) => availableDateKey(year, month, day) !== null);
}

export type LocalDatePart = 'month' | 'year' | 'day';

export function changeLocalDatePart(current: Record<LocalDatePart, number>, part: LocalDatePart, value: number) {
  const next = { ...current };
  next[part] = value;
  const { year, month, day } = next;
  if (part === 'day') return availableDateKey(year, month, day);

  // Keep the result in the requested month and use the previous available day when needed.
  for (let candidate = Math.min(day, daysInMonth(year, month)); candidate >= 1; candidate -= 1) {
    const key = availableDateKey(year, month, candidate);
    if (key) return key;
  }
  return null;
}

export function shiftLocalDay(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}
