const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { parseBaht } = require('./transaction.ts');
const { summarizeMoney } = require('./money-period.ts');
const { createMoneyStorage } = require('../../storage/money-storage.ts');

function moneyDatabaseFixture(t, beforeExec = () => {}) {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-money-'));
  const file = join(directory, 'planner.db');
  const connections = [];
  t.after(() => {
    for (const db of connections) db.close();
    rmSync(directory, { recursive: true });
  });
  return async function open() {
    const db = new DatabaseSync(file);
    connections.push(db);
    return {
      execAsync: async (sql) => {
        beforeExec(sql);
        db.exec(sql);
      },
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
      runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    };
  };
}

test('reopens a categorized THB expense as exact satang and rejects invalid amounts', async (t) => {
  const open = moneyDatabaseFixture(t);
  for (const amount of ['', '0', '-1', '10.999', '1e2', '1000000000']) {
    assert.throws(() => parseBaht(amount), /positive THB amount/);
  }
  const store = createMoneyStorage(open);
  const expense = { id: await store.newId(), dateKey: '2026-12-31', category: 'Food', satang: parseBaht('87,05'), kind: 'expense' };
  assert.equal(expense.satang, 8705);
  await store.add({ ...expense, category: ' Food ' });
  await store.add(expense);
  await assert.rejects(store.add({ ...expense, id: 'invalid', satang: 87.05 }), /valid THB amount/);
  await assert.rejects(store.add({ ...expense, id: 'invalid', kind: 'refund' }), /Choose expense or income/);
  const reopened = createMoneyStorage(open);
  assert.deepEqual(await reopened.list(expense.dateKey), [expense]);
  assert.deepEqual(await reopened.list('2027-01-01'), []);
});

test('migrates and reopens the expense-only database after a failed migration and concurrent retry', async (t) => {
  let attempts = 0;
  const open = moneyDatabaseFixture(t, (sql) => {
    if (sql.startsWith('ALTER TABLE money_entries ADD COLUMN kind') && ++attempts === 1) throw new Error('Migration write failed');
  });
  const legacy = await open();
  await legacy.execAsync(`
    CREATE TABLE money_entries (
      id TEXT PRIMARY KEY NOT NULL,
      date_key TEXT NOT NULL,
      category TEXT NOT NULL,
      satang INTEGER NOT NULL CHECK(satang > 0)
    );
    CREATE INDEX money_entries_by_date ON money_entries(date_key);
    INSERT INTO money_entries (id, date_key, category, satang) VALUES ('food', '2026-12-31', 'Food', 8705);
  `);

  const first = createMoneyStorage(open);
  const second = createMoneyStorage(open);
  const legacyExpense = { id: 'food', dateKey: '2026-12-31', category: 'Food', satang: 8705, kind: 'expense' };
  await assert.rejects(first.list('2026-12-31'), /Migration write failed/);
  assert.deepEqual(await Promise.all([first.list('2026-12-31'), second.list('2026-12-31')]), [[legacyExpense], [legacyExpense]]);
  assert.equal(attempts, 3);

  const income = { id: 'salary', dateKey: '2027-01-01', category: 'Salary', satang: 100075, kind: 'income' };
  await first.add(income);
  await first.add(income);
  assert.deepEqual(await createMoneyStorage(open).list('2026-12-31', '2027-01-01'), [income, legacyExpense]);
});

test('moves and recategorizes a single entry, then deletes by ID without allowing a stale edit to restore it', async (t) => {
  const open = moneyDatabaseFixture(t);
  const store = createMoneyStorage(open);
  const first = '2027-01-04';
  const second = '2027-01-11';
  const expense = { id: 'food\0entry', dateKey: first, category: 'Food', satang: 8000, kind: 'expense' };
  const income = { id: 'income', dateKey: first, category: 'Salary', satang: 100000, kind: 'income' };
  const otherExpense = { id: 'other-food', dateKey: first, category: 'Food', satang: 12000, kind: 'expense' };
  for (const entry of [expense, income, otherExpense]) await store.add(entry);
  const moved = { ...expense, dateKey: second, category: 'Travel' };
  await store.update(moved);
  await store.update(moved);

  const reopened = createMoneyStorage(open);
  const firstWeek = await reopened.list(first, '2027-01-10');
  const secondWeek = await reopened.list(second, '2027-01-17');
  assert.deepEqual(firstWeek, [otherExpense, income]);
  assert.deepEqual(secondWeek, [moved]);
  assert.deepEqual(summarizeMoney(firstWeek), { spent: 12000, income: 100000, net: 88000, spendingByCategory: [['Food', 12000]] });
  assert.deepEqual(summarizeMoney(secondWeek), { spent: 8000, income: 0, net: -8000, spendingByCategory: [['Travel', 8000]] });

  await reopened.remove(moved.id);
  await reopened.remove(moved.id);
  await assert.rejects(store.update(moved), /no longer available/);
  const afterDelete = createMoneyStorage(open);
  assert.deepEqual(await afterDelete.list(second, '2027-01-17'), []);
  assert.deepEqual(await afterDelete.list(first, '2027-01-10'), firstWeek);
});

test('persists separate calendar-month limits and totals only current expenses after corrections', async (t) => {
  const open = moneyDatabaseFixture(t);
  const store = createMoneyStorage(open);
  assert.deepEqual(await store.readMonthlyBudget('2028-02'), { limit: null, spent: 0 });
  for (const month of ['0000-02', '2028-2', '2028-13', '2028-02-01']) {
    await assert.rejects(store.setMonthlyLimit(month, 10000), /month/i);
  }
  for (const limit of [0, -1, 1.2, Infinity, 100_000_000_000]) {
    await assert.rejects(store.setMonthlyLimit('2028-02', limit), /THB/);
  }
  await store.setMonthlyLimit('2028-02', 10000);
  await store.setMonthlyLimit('2028-02', parseBaht('80.05'));
  await store.setMonthlyLimit('2028-03', 15000);
  const february = { id: 'food', dateKey: '2028-02-01', category: 'Food', satang: 10000, kind: 'expense' };
  const leapDay = { ...february, id: 'other', dateKey: '2028-02-29', satang: 2300 };
  await store.add(february);
  await store.add(leapDay);
  await store.add({ ...february, id: 'salary', kind: 'income' });
  const reopened = createMoneyStorage(open);
  assert.deepEqual(await reopened.readMonthlyBudget('2028-02'), { limit: 8005, spent: 12300 });
  assert.deepEqual(await reopened.readMonthlyBudget('2028-03'), { limit: 15000, spent: 0 });

  await reopened.update({ ...february, satang: 7000 });
  assert.deepEqual(await reopened.readMonthlyBudget('2028-02'), { limit: 8005, spent: 9300 });
  await reopened.update({ ...leapDay, dateKey: '2028-03-01' });
  assert.deepEqual(await reopened.readMonthlyBudget('2028-02'), { limit: 8005, spent: 7000 });
  assert.deepEqual(await reopened.readMonthlyBudget('2028-03'), { limit: 15000, spent: 2300 });
  await reopened.remove(leapDay.id);
  await reopened.setMonthlyLimit('2028-02', null);
  await reopened.setMonthlyLimit('2028-02', null);
  const afterClear = createMoneyStorage(open);
  assert.deepEqual(await afterClear.readMonthlyBudget('2028-02'), { limit: null, spent: 7000 });
  assert.deepEqual(await afterClear.readMonthlyBudget('2028-03'), { limit: 15000, spent: 0 });
});

test('compares full Money snapshots for correction, undo and removal without recreating stale rows', async (t) => {
  const open = moneyDatabaseFixture(t);
  const store = createMoneyStorage(open);
  const other = createMoneyStorage(open);
  const original = { id: 'food\0entry', dateKey: '2027-01-04', category: 'Food', satang: 8705, kind: 'expense' };
  const corrected = { ...original, dateKey: '2027-02-01', category: 'Meals', name: 'Takeout\0fixture', satang: 8000 };
  await store.add(original);

  assert.equal(await store.correct(original, corrected), true);
  assert.equal(await store.correct(original, corrected), false);
  assert.equal(await store.correct(original, corrected, true), true);
  assert.equal(await store.correct(corrected, original), true);
  assert.equal(await store.correct(corrected, original, true), true);
  assert.deepEqual(await store.list(original.dateKey), [original]);
  assert.deepEqual(await store.readMonthlyBudget('2027-02'), { limit: null, spent: 0 });

  await store.correct(original, corrected);
  const newer = { ...corrected, name: 'A newer edit' };
  await other.update(newer);
  assert.equal(await store.correct(corrected, original), false);
  assert.equal(await store.correct(original, corrected, true), false);
  await assert.rejects(store.remove(corrected.id, corrected), /This transaction changed/);
  assert.deepEqual(await store.list(corrected.dateKey), [newer]);
  await other.remove(newer.id, newer);
  await other.remove(newer.id, newer);
  assert.equal(await store.correct(corrected, original, true), false);
  assert.deepEqual(await store.list(original.dateKey, corrected.dateKey), []);
});

test('saves reviewed slips atomically, skips existing photo IDs, and keeps retry names and amounts', async (t) => {
  const open = moneyDatabaseFixture(t);
  const store = createMoneyStorage(open);
  const day = '2028-02-29';
  const first = { id: `slip:${'a'.repeat(64)}`, dateKey: day, name: 'LINE MAN', category: 'Food', satang: 8700, kind: 'expense' };
  const second = { ...first, id: `slip:${'b'.repeat(64)}`, name: 'Lunch\0example', satang: 12000 };
  const db = await store.prepareDatabase();
  await db.execAsync(`CREATE TRIGGER fail_slip_batch BEFORE INSERT ON money_entries WHEN NEW.satang = 12000
    BEGIN SELECT raise(ABORT, 'fixture batch failed'); END;`);
  await assert.rejects(store.addSlipExpenses([first, second]), /fixture batch failed/);
  assert.deepEqual(await store.list(day), []);
  await db.execAsync('DROP TRIGGER fail_slip_batch');
  await assert.rejects(store.addSlipExpenses([first, { ...second, name: '' }]), /expense name/i);
  assert.deepEqual(await store.list(day), []);
  assert.equal(await store.addSlipExpenses([first]), 1);

  const reopened = createMoneyStorage(open);
  assert.deepEqual(await reopened.existingSlipIds([first.id, second.id]), new Set([first.id]));
  assert.deepEqual(await reopened.recordSlipExpenses([{ ...first, satang: 1 }, second]), [second.id]);
  assert.equal(await reopened.addSlipExpenses([first, second]), 0);
  assert.deepEqual(await reopened.list(day), [second, first]);
  assert.deepEqual(await reopened.readMonthlyBudget('2028-02'), { limit: null, spent: 20700 });
  await reopened.update({ ...second, dateKey: '2028-03-01', name: 'Corrected lunch', category: 'Meals' });
  assert.deepEqual(await reopened.list('2028-03-01'), [{ ...second, dateKey: '2028-03-01', name: 'Corrected lunch', category: 'Meals' }]);
});
