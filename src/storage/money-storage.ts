import { isMoneyMonth, type MonthlyBudget } from '../features/money/money-period.ts';
import { isSlipId } from '../features/money/slip.ts';
import { isValidSatang, validateTransaction, type Transaction } from '../features/money/transaction.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

const kindColumn = "kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income'))";
const nameColumn = 'name TEXT';
const matchTransaction = `id = ? ->> '$' AND date_key = ? AND category = ? ->> '$'
  AND satang = ? AND kind = ? AND name IS (? ->> '$')`;

function transactionValues({ id, dateKey, category, satang, kind, name }: Transaction) {
  return [JSON.stringify(id), dateKey, JSON.stringify(category), satang, kind, JSON.stringify(name ?? null)];
}

async function hasColumn(db: PlannerDatabase, column: string) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(money_entries)');
  return columns.some(({ name }) => name === column);
}

async function ensureColumn(db: PlannerDatabase, column: string, definition: string) {
  if (await hasColumn(db, column)) return;
  try {
    await db.execAsync(`ALTER TABLE money_entries ADD COLUMN ${definition}`);
  } catch (error) {
    // Another connection may have added the column after we read the schema.
    if (!await hasColumn(db, column)) throw error;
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
      ${kindColumn},
      ${nameColumn}
    );
    CREATE INDEX IF NOT EXISTS money_entries_by_date ON money_entries(date_key);
    CREATE TABLE IF NOT EXISTS money_monthly_limits (
      month_key TEXT PRIMARY KEY NOT NULL,
      satang INTEGER NOT NULL CHECK(typeof(satang) = 'integer' AND satang > 0)
    );
  `, async (db) => {
    await ensureColumn(db, 'kind', kindColumn);
    await ensureColumn(db, 'name', nameColumn);
  });

  async function recordSlipExpenses(entries: readonly Transaction[]) {
    const expenses = entries.map((entry) => {
      if (!isSlipId(entry.id) || entry.kind !== 'expense' || entry.name === undefined) {
        throw new RangeError('Every slip needs an expense name.');
      }
      return validateTransaction(entry);
    });
    // One statement commits the entire reviewed batch. A matching photo ID is safe to retry.
    const rows = await (await database()).getAllAsync<{ id: string }>(`
      INSERT INTO money_entries (id, date_key, category, satang, kind, name)
      SELECT value ->> '$.id', value ->> '$.dateKey', value ->> '$.category', value ->> '$.satang', 'expense', value ->> '$.name'
      FROM json_each(?) WHERE true ON CONFLICT (id) DO NOTHING RETURNING id
    `, JSON.stringify(expenses));
    return rows.map(({ id }) => id);
  }

  return {
    prepareDatabase: database,
    async newId() { return newPlannerId(await database()); },
    async list(start: string, end = start): Promise<Transaction[]> {
      const rows = await (await database()).getAllAsync<Omit<Transaction, 'id' | 'category' | 'name'> & { idJson: string; categoryJson: string; nameJson: string }>(`
        SELECT json_quote(id) AS idJson, date_key AS dateKey, json_quote(category) AS categoryJson, satang, kind, json_quote(name) AS nameJson
        FROM money_entries WHERE date_key BETWEEN ? AND ? ORDER BY date_key DESC, rowid DESC
      `, start, end);
      return rows.map(({ idJson, categoryJson, nameJson, ...row }) => ({
        ...row, id: JSON.parse(idJson), category: JSON.parse(categoryJson), ...(nameJson === 'null' ? {} : { name: JSON.parse(nameJson) }),
      }));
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
      const { id, dateKey, category, satang, kind, name } = validateTransaction(entry);
      await (await database()).runAsync(`
        INSERT INTO money_entries (id, date_key, category, satang, kind, name) VALUES (? ->> '$', ?, ? ->> '$', ?, ?, ? ->> '$')
        ON CONFLICT (id) DO NOTHING
      `, JSON.stringify(id), dateKey, JSON.stringify(category), satang, kind, JSON.stringify(name ?? null));
    },
    async existingSlipIds(ids: readonly string[]) {
      const rows = await (await database()).getAllAsync<{ id: string }>(`
        SELECT id FROM money_entries WHERE id IN (SELECT value FROM json_each(?))
      `, JSON.stringify(ids));
      return new Set(rows.map(({ id }) => id));
    },
    recordSlipExpenses,
    async addSlipExpenses(entries: readonly Transaction[]) {
      return (await recordSlipExpenses(entries)).length;
    },
    async update(entry: Transaction) {
      const { id, dateKey, category, satang, kind, name } = validateTransaction(entry);
      const { changes } = await (await database()).runAsync(`
        UPDATE money_entries SET date_key = ?, category = ? ->> '$', satang = ?, kind = ?, name = COALESCE(? ->> '$', name)
        WHERE id = ? ->> '$'
      `, dateKey, JSON.stringify(category), satang, kind, JSON.stringify(name ?? null), JSON.stringify(id));
      if (changes === 0) throw new RangeError('This transaction is no longer available.');
    },
    async correct(expectedEntry: Transaction, nextEntry: Transaction, retry = false) {
      validateTransaction(nextEntry);
      if (expectedEntry.id !== nextEntry.id) throw new RangeError('This correction changes the transaction identity.');
      const db = await database();
      const [, dateKey, category, satang, kind, name] = transactionValues(nextEntry);
      const { changes } = await db.runAsync(`
        UPDATE money_entries SET date_key = ?, category = ? ->> '$', satang = ?, kind = ?, name = ? ->> '$'
        WHERE ${matchTransaction}
      `, dateKey, category, satang, kind, name, ...transactionValues(expectedEntry));
      if (changes > 0) return true;
      if (!retry) return false;
      const rows = await db.getAllAsync(`SELECT 1 FROM money_entries WHERE ${matchTransaction}`, ...transactionValues(nextEntry));
      return rows.length > 0;
    },
    async remove(id: string, expected?: Transaction) {
      const db = await database();
      if (expected === undefined) {
        await db.runAsync("DELETE FROM money_entries WHERE id = ? ->> '$'", JSON.stringify(id));
        return;
      }
      if (expected.id !== id) throw new RangeError('This removal changes the transaction identity.');
      const { changes } = await db.runAsync(`DELETE FROM money_entries WHERE ${matchTransaction}`, ...transactionValues(expected));
      if (changes > 0) return;
      const rows = await db.getAllAsync("SELECT 1 FROM money_entries WHERE id = ? ->> '$'", JSON.stringify(id));
      if (rows.length > 0) throw new RangeError('This transaction changed. Cancel and reopen it to review the changes.');
    },
  };
}
