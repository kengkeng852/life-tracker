import { parseLocalDate } from '../../dates/local-date.ts';

export type AppointmentDraft = { title: string; dateKey: string; time: string };
export type Appointment = AppointmentDraft & { id: string };
export const appointmentTitleLimit = 120;

export function normalizeAppointment(values: AppointmentDraft): { appointment: AppointmentDraft } | { error: string } {
  const title = values.title.trim();
  const dateKey = values.dateKey.trim();
  const time = values.time.trim();
  if (!title) return { error: 'Enter an event title.' };
  if (title.length > appointmentTitleLimit) return { error: 'Keep the event title within 120 characters.' };
  if (!parseLocalDate(dateKey)) return { error: 'Enter a valid date in YYYY-MM-DD format.' };
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: 'Enter a time in 24-hour HH:MM format.' };
  return { appointment: { title, dateKey, time } };
}
