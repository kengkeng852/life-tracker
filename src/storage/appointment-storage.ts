import { type Appointment, type AppointmentDraft, normalizeAppointment } from '../features/planner/appointment.ts';

type AppointmentDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string, ...params: string[]) => Promise<Row[]>;
  runAsync: (sql: string, ...params: string[]) => Promise<{ changes: number }>;
};

export function createAppointmentStorage(openDatabase: () => Promise<AppointmentDatabase>) {
  let connection: Promise<AppointmentDatabase> | undefined;
  function database() {
    connection ??= openDatabase().then(async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS planner_appointments (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          date_key TEXT NOT NULL,
          time TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS planner_appointments_by_day
          ON planner_appointments (date_key, time, id);
      `);
      return db;
    }).catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
    return connection;
  }

  return {
    async list(dateKey: string) {
      const db = await database();
      return db.getAllAsync<Appointment>(`
        SELECT id, title, date_key AS dateKey, time
        FROM planner_appointments WHERE date_key = ? ORDER BY time, id
      `, dateKey);
    },
    async newId() {
      const db = await database();
      const [row] = await db.getAllAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id');
      return row.id;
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
  };
}
