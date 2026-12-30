import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date.ts';
import type { Note } from './note.ts';

export function captureDateLabel(dateKey: string) {
  return parseLocalDate(dateKey)?.toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
  }) ?? dateKey;
}

export function noteDateLabel(dateKey: string, options: Intl.DateTimeFormatOptions) {
  return parseLocalDate(dateKey)?.toLocaleDateString('en-GB', options) ?? dateKey;
}

export function noteDayHeading(dateKey: string, today: Date) {
  if (dateKey === localDateKey(today)) return 'Today';
  if (dateKey === localDateKey(shiftLocalDay(today, -1))) return 'Yesterday';
  return captureDateLabel(dateKey);
}

export const shortNoteDate = { day: 'numeric', month: 'short' } as const;

export function noteTime(createdAt: number) {
  return new Date(createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

const months = Array.from({ length: 12 }, (_, index) =>
  new Date(2000, index, 1).toLocaleDateString('en-GB', { month: 'long' }));

export type NoteDateFields = { day: string; month: string; year: string };

export function noteDateFields(date: string | null): NoteDateFields {
  if (!date) return { day: '', month: '', year: '' };
  return { day: String(Number(date.slice(8))), month: noteDateLabel(date, { month: 'long' }), year: date.slice(0, 4) };
}

export function noteDateFromFields(fields: NoteDateFields) {
  const day = fields.day.trim();
  const year = fields.year.trim();
  const month = fields.month.trim().toLowerCase();
  if (!day && !month && !year) return null;
  const monthNumber = /^\d{1,2}$/.test(month) ? Number(month) :
    months.findIndex((name) => name.toLowerCase() === month || name.toLowerCase().slice(0, 3) === month) + 1;
  if (!/^\d{1,2}$/.test(day) || !/^\d{4}$/.test(year)) return undefined;
  const key = `${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return parseLocalDate(key) ? key : undefined;
}

export function captureSections(notes: Note[]) {
  const days = new Map<string, Note[]>();
  for (const note of notes) {
    const day = days.get(note.dateKey);
    if (day) day.push(note);
    else days.set(note.dateKey, [note]);
  }
  return Array.from(days, ([key, data]) => ({ key, data }));
}
