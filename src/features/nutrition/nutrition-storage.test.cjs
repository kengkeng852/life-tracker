const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNutritionStorage } = require('../../storage/nutrition-storage.ts');
const { readNutrients } = require('./meal.ts');

function databaseFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-nutrition-'));
  let connection;
  let fail = false;
  t.after(() => {
    connection?.close();
    rmSync(directory, { recursive: true });
  });
  async function open() {
    connection?.close();
    const db = connection = new DatabaseSync(join(directory, 'planner.db'));
    return {
      execAsync: async (sql) => db.exec(sql),
      getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
      runAsync: async (sql, ...args) => {
        const result = db.prepare(sql).run(...args);
        if (fail) {
          fail = false;
          throw new Error('Connection failed after writing');
        }
        return result;
      },
    };
  }
  return { open, failNextWrite: () => { fail = true; } };
}

test('logs known totals and repeats an exact favorite after retry and reopen', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const day = '2026-12-31';
  const nextDay = '2027-01-01';
  const meal = { name: 'Krapao', nutrients: readNutrients(['670.25', '38,3', '80', '22']) };
  assert.deepEqual(meal.nutrients, [670.25, 38.3, 80, 22]);
  await assert.rejects(storage.log('missing', day, { ...meal, nutrients: readNutrients(['1', '', '0', '0']) }, false), RangeError);
  failNextWrite();
  await assert.rejects(storage.log('first', day, meal, true), /failed after writing/);
  await storage.log('first', day, meal, true);
  await assert.rejects(storage.log('duplicate', day, { ...meal, name: ' KRAPAO ' }, true), /already exists/);
  await storage.log('single', day, { name: 'Tea', nutrients: [0, 0, 0, 0] }, false);

  const reopened = createNutritionStorage(open);
  const [favorite] = await reopened.listFavorites();
  assert.deepEqual(favorite, { id: 'first', ...meal });
  await reopened.log('repeat', nextDay, favorite, false);
  assert.deepEqual(await reopened.listMeals(nextDay), [{ id: 'repeat', ...meal }]);
  assert.deepEqual(await reopened.listMeals(day), [{ id: 'single', name: 'Tea', nutrients: [0, 0, 0, 0] }, favorite]);
  assert.deepEqual(await reopened.listFavorites(), [favorite]);
});
