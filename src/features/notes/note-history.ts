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

export function captureSections(notes: Note[]) {
  const days = new Map<string, Note[]>();
  for (const note of notes) {
    const day = days.get(note.dateKey);
    if (day) day.push(note);
    else days.set(note.dateKey, [note]);
  }
  return Array.from(days, ([key, data]) => ({ key, data }));
}
