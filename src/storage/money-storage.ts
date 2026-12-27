import { validateExpense, type Expense } from '../features/money/transaction.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

export function createMoneyStorage(open: () => Promise<PlannerDatabase>) {
  const database = preparePlannerTable(open, `
    CREATE TABLE IF NOT EXISTS money_entries (
      id TEXT PRIMARY KEY NOT NULL,
      date_key TEXT NOT NULL,
      category TEXT NOT NULL,
      satang INTEGER NOT NULL CHECK(satang > 0)
    );
    CREATE INDEX IF NOT EXISTS money_entries_by_date ON money_entries(date_key);
  `);
  return {
    prepareDatabase: database,
    async newId() { return newPlannerId(await database()); },
    async list(start: string, end = start): Promise<Expense[]> {
      const rows = await (await database()).getAllAsync<Omit<Expense, 'category'> & { categoryJson: string }>(`
        SELECT id, date_key AS dateKey, json_quote(category) AS categoryJson, satang
        FROM money_entries WHERE date_key BETWEEN ? AND ? ORDER BY date_key DESC, rowid DESC
      `, start, end);
      return rows.map(({ categoryJson, ...row }) => ({ ...row, category: JSON.parse(categoryJson) as string }));
    },
    async add(expense: Expense) {
      const { id, dateKey, category, satang } = validateExpense(expense);
      await (await database()).runAsync(`
        INSERT INTO money_entries (id, date_key, category, satang) VALUES (?, ?, ? ->> '$', ?)
        ON CONFLICT (id) DO NOTHING
      `, id, dateKey, JSON.stringify(category), satang);
    },
  };
}
