type BindValue = string | number;

export type PlannerDatabase = {
  execAsync: (sql: string) => Promise<void>;
  getAllAsync: <Row>(sql: string, ...params: BindValue[]) => Promise<Row[]>;
  runAsync: (sql: string, ...params: BindValue[]) => Promise<{ changes: number }>;
};

export function preparePlannerTable(open: () => Promise<PlannerDatabase>, schema: string, migrate?: (db: PlannerDatabase) => Promise<void>) {
  let opening: Promise<PlannerDatabase> | undefined;
  let connection: Promise<PlannerDatabase> | undefined;

  function openConnection() {
    opening ??= open().catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  }

  return async function database(beforeInitialize?: (db: PlannerDatabase) => Promise<void>) {
    // A restore-only refusal should never reject a concurrent Planner read or write.
    if (beforeInitialize && !connection) await beforeInitialize(await openConnection());
    connection ??= openConnection().then(async (db) => {
      await db.execAsync(schema);
      await migrate?.(db);
      return db;
    }).catch((error: unknown) => {
      opening = undefined;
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
