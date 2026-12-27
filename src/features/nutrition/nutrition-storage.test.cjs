const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNutritionStorage, NutritionNameConflictError } = require('../../storage/nutrition-storage.ts');
const { readNutrients, weighIngredient } = require('./meal.ts');
const { defaultTargets, targetStatus } = require('./targets.ts');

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
  await assert.rejects(storage.log('duplicate', day, { ...meal, name: ' KRAPAO ' }, true), {
    constructor: NutritionNameConflictError,
    message: 'A favorite with that name already exists.',
  });
  await storage.log('single', day, { name: 'Tea', nutrients: [0, 0, 0, 0] }, false);

  const reopened = createNutritionStorage(open);
  const [favorite] = await reopened.listFavorites();
  assert.deepEqual(favorite, { id: 'first', ...meal });
  await reopened.log('repeat', nextDay, favorite, false);
  assert.deepEqual(await reopened.listMeals(nextDay), [{ id: 'repeat', ...meal }]);
  assert.deepEqual(await reopened.listMeals(day), [{ id: 'single', name: 'Tea', nutrients: [0, 0, 0, 0] }, favorite]);
  assert.deepEqual(await reopened.listFavorites(), [favorite]);
});

test('reopens a personal ingredient and scales each nutrient against its reference weight', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const ingredient = { name: 'Nut butter', referenceGrams: 32.5, nutrients: [190.5, 7.25, 7, 16] };
  await assert.rejects(storage.saveIngredient('invalid', { ...ingredient, referenceGrams: 0 }), /reference weight/);
  failNextWrite();
  await assert.rejects(storage.saveIngredient('butter', ingredient), /failed after writing/);
  await storage.saveIngredient('butter', ingredient);
  await assert.rejects(storage.saveIngredient('duplicate', { ...ingredient, name: ' NUT BUTTER ' }), {
    constructor: NutritionNameConflictError,
    message: 'An ingredient with that name already exists.',
  });
  const reopened = createNutritionStorage(open);
  assert.deepEqual(await reopened.listIngredients(), [{ id: 'butter', ...ingredient }]);
  const [saved] = await reopened.listIngredients();
  assert.deepEqual(weighIngredient(saved, 16.25), [95.25, 3.625, 3.5, 8]);
  assert.throws(() => weighIngredient(saved, 0), /amount greater than zero/);
  assert.deepEqual(await reopened.listMeals('2026-12-31'), []);
});

test('keeps saved recipes and past logs separate when building a new recipe', async (t) => {
  const { open } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const yogurt = { name: 'Yogurt', referenceGrams: 100, nutrients: [90, 9, 4, 4], grams: 150 };
  const berries = { name: 'Strawberries', referenceGrams: 100, nutrients: [32, 0.7, 7.7, 0.3], grams: 25 };
  const first = { name: 'Smoothie One', nutrients: [143, 13.675, 7.925, 6.075], parts: [yogurt, berries] };
  await storage.log('one', '2026-12-31', first, true);
  const second = { name: 'Smoothie Two', nutrients: [0, 0, 0, 0], parts: [{ ...berries, grams: 50 }] };
  await storage.log('two', '2027-01-01', second, true);

  const reopened = createNutritionStorage(open);
  const [one, two] = await reopened.listFavorites();
  assert.deepEqual(one, { id: 'one', ...first });
  assert.deepEqual(two, { ...second, id: 'two', nutrients: [16, 0.35, 3.85, 0.15] });
  assert.deepEqual(await reopened.listMeals('2026-12-31'), [one]);
  assert.deepEqual(await reopened.listMeals('2027-01-01'), [two]);
});

test('persists both target sets and distinguishes below, exact and above target', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  assert.deepEqual(await storage.readTargets(), defaultTargets);
  const target = { rest: [900, 55, 100, 30], workout: [1200, 80, 120, 45] };
  await assert.rejects(storage.saveTargets({ ...target, rest: [0, 55, 100, 30] }), /positive amount/);
  failNextWrite();
  await assert.rejects(storage.saveTargets(target), /failed after writing/);
  await storage.saveTargets(target);
  assert.deepEqual(await createNutritionStorage(open).readTargets(), target);
  assert.equal(targetStatus(875, 900), '25 left');
  assert.equal(targetStatus(900, 900), 'Goal met');
  assert.equal(targetStatus(925, 900), '25 over');
});

test('moves one lifting plan atomically, rejects occupied dates and survives retry and reopen', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  await storage.savePlan('morning', '2026-12-31');
  await storage.savePlan('other', '2027-01-02');
  await assert.rejects(storage.savePlan('morning', '2027-01-02'), /already planned/);
  assert.equal((await storage.listPlans('2026-12-31')).length, 1);
  failNextWrite();
  await assert.rejects(storage.savePlan('morning', '2027-01-01'), /failed after writing/);
  await storage.savePlan('morning', '2027-01-01');
  const reopened = createNutritionStorage(open);
  assert.deepEqual(await reopened.listPlans('2026-12-31'), []);
  assert.deepEqual((await reopened.listPlans('2027-01-01', '2027-01-02')).map((row) => ({ ...row })), [
    { id: 'morning', dateKey: '2027-01-01' }, { id: 'other', dateKey: '2027-01-02' },
  ]);
});

test('corrects and removes one dated log without changing a saved serving or another date', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const original = { name: 'Krapao', nutrients: [670, 38, 80, 22] };
  const corrected = { name: 'Krapao, small', nutrients: [330, 19, 40, 11] };
  const first = '2026-12-31';
  const second = '2027-01-01';
  await storage.log('saved', first, original, true);
  await storage.log('other', second, original, false);
  await assert.rejects(storage.updateLog('saved', second, corrected), /unavailable/);
  await storage.updateLog('saved', first, corrected);
  assert.deepEqual(await storage.listMeals(first), [{ id: 'saved', ...corrected }]);
  failNextWrite();
  await assert.rejects(storage.removeLog('saved', first), /failed after writing/);
  await storage.removeLog('saved', first);
  const reopened = createNutritionStorage(open);
  assert.deepEqual(await reopened.listMeals(first), []);
  assert.deepEqual(await reopened.listMeals(second), [{ id: 'other', ...original }]);
  assert.deepEqual(await reopened.listFavorites(), [{ id: 'saved', ...original }]);
});
