import { parseLocalDate } from '../../dates/local-date.ts';

export type AppointmentDraft = { title: string; dateKey: string; time: string; endTime?: string };
export type Appointment = AppointmentDraft & { id: string };
export const appointmentTitleLimit = 120;
export const appointmentTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function appointmentDuration({ time, endTime }: AppointmentDraft) {
  if (!endTime) return null;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  return minutes(endTime) - minutes(time);
}

export function normalizeAppointment(values: AppointmentDraft): { appointment: AppointmentDraft } | { error: string } {
  const title = values.title.trim();
  const dateKey = values.dateKey.trim();
  const time = values.time.trim();
  const endTime = values.endTime?.trim();
  if (!title) return { error: 'Enter an event title.' };
  if (title.length > appointmentTitleLimit) return { error: 'Keep the event title within 120 characters.' };
  if (!parseLocalDate(dateKey)) return { error: 'Enter a valid date in YYYY-MM-DD format.' };
  if (!appointmentTimePattern.test(time)) return { error: 'Enter a time in 24-hour HH:MM format.' };
  if (endTime && !appointmentTimePattern.test(endTime)) return { error: 'Enter an end time in 24-hour HH:MM format.' };
  if (endTime && endTime <= time) return { error: 'Choose an end time after the start time on the same day.' };
  return { appointment: { title, dateKey, time, ...(endTime ? { endTime } : {}) } };
}
