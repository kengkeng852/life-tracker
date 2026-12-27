import { validateTransaction, type Transaction } from '../features/money/transaction.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

const kindColumn = "kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income'))";

async function hasKindColumn(db: PlannerDatabase) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(money_entries)');
  return columns.some(({ name }) => name === 'kind');
}

async function migrateMoneyEntries(db: PlannerDatabase) {
  if (await hasKindColumn(db)) return;
  try {
    await db.execAsync(`ALTER TABLE money_entries ADD COLUMN ${kindColumn}`);
  } catch (error) {
    // Another connection may have added the column after we read the schema.
    if (!await hasKindColumn(db)) throw error;
  }
}

export function createMoneyStorage(open: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(open, `
    CREATE TABLE IF NOT EXISTS money_entries (
      id TEXT PRIMARY KEY NOT NULL,
      date_key TEXT NOT NULL,
      category TEXT NOT NULL,
      satang INTEGER NOT NULL CHECK(satang > 0),
      ${kindColumn}
    );
    CREATE INDEX IF NOT EXISTS money_entries_by_date ON money_entries(date_key);
  `, migrateMoneyEntries);
  return {
    prepareDatabase: database,
    async newId() { return newPlannerId(await database()); },
    async list(start: string, end = start): Promise<Transaction[]> {
      const rows = await (await database()).getAllAsync<Omit<Transaction, 'category'> & { categoryJson: string }>(`
        SELECT id, date_key AS dateKey, json_quote(category) AS categoryJson, satang, kind
        FROM money_entries WHERE date_key BETWEEN ? AND ? ORDER BY date_key DESC, rowid DESC
      `, start, end);
      return rows.map(({ categoryJson, ...row }) => ({ ...row, category: JSON.parse(categoryJson) as string }));
    },
    async add(entry: Transaction) {
      const { id, dateKey, category, satang, kind } = validateTransaction(entry);
      await (await database()).runAsync(`
        INSERT INTO money_entries (id, date_key, category, satang, kind) VALUES (?, ?, ? ->> '$', ?, ?)
        ON CONFLICT (id) DO NOTHING
      `, id, dateKey, JSON.stringify(category), satang, kind);
    },
  };
}
