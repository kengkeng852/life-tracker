import { type Appointment, type AppointmentDraft, normalizeAppointment } from '../features/planner/appointment.ts';
import { type PlannerDatabase, newPlannerId, preparePlannerTable } from './planner-database.ts';

export function createAppointmentStorage(openDatabase: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(openDatabase, `
    CREATE TABLE IF NOT EXISTS planner_appointments (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      date_key TEXT NOT NULL,
      time TEXT NOT NULL,
      end_time TEXT
    );
    CREATE INDEX IF NOT EXISTS planner_appointments_by_day
      ON planner_appointments (date_key, time, id);
  `, async (db) => {
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(planner_appointments)');
    if (!columns.some(({ name }) => name === 'end_time')) {
      await db.execAsync('ALTER TABLE planner_appointments ADD COLUMN end_time TEXT');
    }
  });

  return {
    prepareDatabase: database,
    async list(dateKey: string) {
      const db = await database();
      const rows = await db.getAllAsync<Omit<Appointment, 'endTime'> & { endTime: string | null }>(`
        SELECT id, title, date_key AS dateKey, time, end_time AS endTime
        FROM planner_appointments WHERE date_key = ? ORDER BY time, id
      `, dateKey);
      return rows.map(({ endTime, ...row }) => endTime === null ? row : { ...row, endTime });
    },
    async newId() {
      return newPlannerId(await database());
    },
    async save(id: string, values: AppointmentDraft, isNew: boolean) {
      const result = normalizeAppointment(values);
      if ('error' in result) throw new RangeError(result.error);
      const { title, dateKey, time, endTime } = result.appointment;
      const db = await database();
      if (isNew) {
        await db.runAsync(`
          INSERT INTO planner_appointments (id, title, date_key, time, end_time) VALUES (?, ?, ?, ?, nullif(?, ''))
          ON CONFLICT (id) DO UPDATE SET title = excluded.title, date_key = excluded.date_key,
            time = excluded.time, end_time = excluded.end_time
        `, id, title, dateKey, time, endTime ?? '');
      } else {
        const { changes } = await db.runAsync(`
          UPDATE planner_appointments SET title = ?, date_key = ?, time = ?, end_time = nullif(?, '') WHERE id = ?
        `, title, dateKey, time, endTime ?? '', id);
        if (changes === 0) throw new Error('Appointment is unavailable.');
      }
    },
    async remove(id: string) {
      const db = await database();
      await db.runAsync('DELETE FROM planner_appointments WHERE id = ?', id);
    },
  };
}
