import { isMoneyMonth, type MonthlyBudget } from '../features/money/money-period.ts';
import { isValidSatang, validateTransaction, type Transaction } from '../features/money/transaction.ts';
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

function validateMonth(month: string) {
  if (!isMoneyMonth(month)) throw new RangeError('Enter a month in YYYY-MM format.');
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
    CREATE TABLE IF NOT EXISTS money_monthly_limits (
      month_key TEXT PRIMARY KEY NOT NULL,
      satang INTEGER NOT NULL CHECK(typeof(satang) = 'integer' AND satang > 0)
    );
  `, migrateMoneyEntries);
  return {
    prepareDatabase: database,
    async newId() { return newPlannerId(await database()); },
    async list(start: string, end = start): Promise<Transaction[]> {
      const rows = await (await database()).getAllAsync<Omit<Transaction, 'id' | 'category'> & { idJson: string; categoryJson: string }>(`
        SELECT json_quote(id) AS idJson, date_key AS dateKey, json_quote(category) AS categoryJson, satang, kind
        FROM money_entries WHERE date_key BETWEEN ? AND ? ORDER BY date_key DESC, rowid DESC
      `, start, end);
      return rows.map(({ idJson, categoryJson, ...row }) => ({ ...row, id: JSON.parse(idJson), category: JSON.parse(categoryJson) }));
    },
    async readMonthlyBudget(month: string): Promise<MonthlyBudget> {
      validateMonth(month);
      const [{ limit, spent }] = await (await database()).getAllAsync<MonthlyBudget>(`
        SELECT (SELECT satang FROM money_monthly_limits WHERE month_key = ?) AS "limit",
          COALESCE(SUM(satang), 0) AS spent
        FROM money_entries WHERE date_key BETWEEN ? AND ? AND kind = 'expense'
      `, month, `${month}-01`, `${month}-31`);
      return { limit, spent };
    },
    async setMonthlyLimit(month: string, satang: number | null) {
      validateMonth(month);
      if (satang !== null && !isValidSatang(satang)) throw new RangeError('Enter a valid THB limit.');
      const db = await database();
      if (satang === null) {
        await db.runAsync('DELETE FROM money_monthly_limits WHERE month_key = ?', month);
      } else {
        await db.runAsync(`
          INSERT INTO money_monthly_limits (month_key, satang) VALUES (?, ?)
          ON CONFLICT (month_key) DO UPDATE SET satang = excluded.satang
        `, month, satang);
      }
    },
    async add(entry: Transaction) {
      const { id, dateKey, category, satang, kind } = validateTransaction(entry);
      await (await database()).runAsync(`
        INSERT INTO money_entries (id, date_key, category, satang, kind) VALUES (? ->> '$', ?, ? ->> '$', ?, ?)
        ON CONFLICT (id) DO NOTHING
      `, JSON.stringify(id), dateKey, JSON.stringify(category), satang, kind);
    },
    async update(entry: Transaction) {
      const { id, dateKey, category, satang, kind } = validateTransaction(entry);
      const { changes } = await (await database()).runAsync(`
        UPDATE money_entries SET date_key = ?, category = ? ->> '$', satang = ?, kind = ? WHERE id = ? ->> '$'
      `, dateKey, JSON.stringify(category), satang, kind, JSON.stringify(id));
      if (changes === 0) throw new RangeError('This transaction is no longer available.');
    },
    async remove(id: string) {
      await (await database()).runAsync("DELETE FROM money_entries WHERE id = ? ->> '$'", JSON.stringify(id));
    },
  };
}
