import { parseLocalDate } from '../../dates/local-date.ts';
import type { Note } from './note.ts';

export function captureDateLabel(dateKey: string) {
  return parseLocalDate(dateKey)?.toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
  }) ?? dateKey;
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
