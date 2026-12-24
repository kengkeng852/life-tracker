type BindValue = string | number;

export type PlannerDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string, ...params: BindValue[]) => Promise<Row[]>;
  runAsync: (sql: string, ...params: BindValue[]) => Promise<{ changes: number }>;
};

export function preparePlannerTable(open: () => Promise<PlannerDatabase>, schema: string, migrate?: (db: PlannerDatabase) => Promise<void>) {
  let connection: Promise<PlannerDatabase> | undefined;
  return function database() {
    connection ??= open().then(async (db) => {
      await db.execAsync(schema);
      await migrate?.(db);
      return db;
    }).catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
    return connection;
  };
}

export async function newPlannerId(db: PlannerDatabase) {
  const [row] = await db.getAllAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id');
  return row.id;
}
