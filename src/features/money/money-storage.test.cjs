const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { parseBaht } = require('./transaction.ts');
const { createMoneyStorage } = require('../../storage/money-storage.ts');

test('reopens a categorized THB expense as exact satang and rejects invalid amounts', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-money-'));
  let connection;
  t.after(() => { connection?.close(); rmSync(directory, { recursive: true }); });
  async function open() {
    connection?.close();
    const db = connection = new DatabaseSync(join(directory, 'planner.db'));
    return {
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
      runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    };
  }
  for (const amount of ['', '0', '-1', '10.999', '1e2', '1000000000']) {
    assert.throws(() => parseBaht(amount), /positive THB amount/);
  }
  const store = createMoneyStorage(open);
  const expense = { id: await store.newId(), dateKey: '2026-12-31', category: 'Food', satang: parseBaht('87,05') };
  assert.equal(expense.satang, 8705);
  await store.add({ ...expense, category: ' Food ' });
  await store.add(expense);
  await assert.rejects(store.add({ ...expense, id: 'invalid', satang: 87.05 }), /valid THB amount/);
  const reopened = createMoneyStorage(open);
  assert.deepEqual(await reopened.list(expense.dateKey), [expense]);
  assert.deepEqual(await reopened.list('2027-01-01'), []);
});
