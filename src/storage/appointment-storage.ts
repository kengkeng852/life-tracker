import { type Appointment, type AppointmentDraft, normalizeAppointment } from '../features/planner/appointment.ts';
import { type PlannerDatabase, newPlannerId, preparePlannerTable } from './planner-database.ts';

export function createAppointmentStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS planner_appointments (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      date_key TEXT NOT NULL,
      time TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS planner_appointments_by_day
      ON planner_appointments (date_key, time, id);
  `);

  return {
    prepareDatabase: database,
    async list(dateKey: string) {
      const db = await database();
      return db.getAllAsync<Appointment>(`
        SELECT id, title, date_key AS dateKey, time
        FROM planner_appointments WHERE date_key = ? ORDER BY time, id
      `, dateKey);
    },
    async newId() {
      return newPlannerId(await database());
    },
    async save(id: string, values: AppointmentDraft, isNew: boolean) {
      const result = normalizeAppointment(values);
      if ('error' in result) throw new RangeError(result.error);
      const { title, dateKey, time } = result.appointment;
      const db = await database();
      if (isNew) {
        await db.runAsync(`
          INSERT INTO planner_appointments (id, title, date_key, time) VALUES (?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET title = excluded.title, date_key = excluded.date_key, time = excluded.time
        `, id, title, dateKey, time);
      } else {
        const { changes } = await db.runAsync(`
          UPDATE planner_appointments SET title = ?, date_key = ?, time = ? WHERE id = ?
        `, title, dateKey, time, id);
        if (changes === 0) throw new Error('Appointment is unavailable.');
      }
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync('DELETE FROM planner_appointments WHERE id = ?', id);
    },
  };
}
