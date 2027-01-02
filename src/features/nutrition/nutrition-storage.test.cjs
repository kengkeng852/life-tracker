const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const { createNutritionStorage, NutritionNameConflictError } = require('../../storage/nutrition-storage.ts');
const { readNutrients, weighIngredient } = require('./meal.ts');
const { defaultTargets, parseLocalPresets, targetStatus } = require('./targets.ts');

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

test('returns six unique recent meal snapshots ordered by the latest log across dates', async (t) => {
  const { open } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const meal = { name: 'Rice', nutrients: [150, 2, 29, 1] };
  const largePortion = { ...meal, nutrients: [300, 4, 58, 2] };
  await storage.log('rice', '2026-12-31', meal, true);
  for (let index = 0; index < 5; index++) {
    await storage.log(`other-${index}`, '2027-01-01', { ...meal, name: `Meal ${index}` }, false);
  }
  await storage.log('large', '2027-01-01', largePortion, false);
  await storage.log('repeat', '2026-12-30', meal, false);

  const reopened = createNutritionStorage(open);
  const recent = await reopened.listRecentMeals();
  assert.deepEqual(recent.map(({ id }) => id), ['repeat', 'large', 'other-4', 'other-3', 'other-2', 'other-1']);
  assert.deepEqual(recent.slice(0, 2), [{ id: 'repeat', ...meal }, { id: 'large', ...largePortion }]);
  const [loggedRepeat] = await reopened.listMeals('2026-12-30');
  await reopened.removeLog('repeat', '2026-12-30', loggedRepeat);
  assert.deepEqual((await reopened.listRecentMeals()).map(({ id }) => id),
    ['large', 'other-4', 'other-3', 'other-2', 'other-1', 'other-0']);
  assert.deepEqual(await reopened.listFavorites(), [{ id: 'rice', ...meal }]);
});

test('deduplicates reordered weighed parts across recent pages while keeping distinct weights', async (t) => {
  const { open } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  const day = '2027-01-01';
  const bowl = { name: 'Rice bowl', nutrients: [150, 2, 29, 1] };
  const rice = { name: 'Rice', nutrients: [150, 2, 29, 1], referenceGrams: 100, grams: 100 };
  const reordered = { name: 'Rice', referenceGrams: 100, nutrients: [150, 2, 29, 1], grams: 100 };
  await storage.log('older', day, { ...bowl, parts: [rice] }, false);
  await storage.log('large', day, { ...bowl, parts: [{ ...rice, grams: 200 }] }, false);
  for (let index = 0; index < 36; index++) {
    await storage.log(`repeat-${index}`, day, { ...bowl, parts: [index % 2 === 0 ? rice : reordered] }, false);
  }

  const reopened = createNutritionStorage(open);
  assert.deepEqual((await reopened.listRecentMeals()).map(({ id, parts }) => [id, parts[0].grams]),
    [['repeat-35', 100], ['large', 200]]);
  const logs = await reopened.listMeals(day);
  assert.deepEqual(Object.keys(logs[0].parts[0]), Object.keys(reordered));
  assert.deepEqual(Object.keys(logs.at(-1).parts[0]), Object.keys(rice));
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

test('persists all three target sets and distinguishes below, exact and above target', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const storage = createNutritionStorage(open);
  assert.deepEqual(await storage.readTargets(), defaultTargets);
  const target = { rest: [900, 55, 100, 30], weights: [1200, 80, 120, 45], cardio: [1100, 70, 120, 40] };
  await assert.rejects(storage.saveTargets({ ...target, rest: [0, 55, 100, 30] }), /positive amount/);
  failNextWrite();
  await assert.rejects(storage.saveTargets(target), /failed after writing/);
  await storage.saveTargets(target);
  assert.deepEqual(await createNutritionStorage(open).readTargets(), target);
  assert.equal(targetStatus(875, 900), '25 left');
  assert.equal(targetStatus(900, 900), 'Goal met');
  assert.equal(targetStatus(925, 900), '25 over');
});

test('accepts local defaults only as three complete positive rows and stores a fresh installation seed', async (t) => {
  const { open } = databaseFixture(t);
  const input = '901,55,100,30|1201,80,120,45|1101.5,70,120,40';
  const presets = { rest: [901, 55, 100, 30], weights: [1201, 80, 120, 45], cardio: [1101.5, 70, 120, 40] };
  assert.deepEqual(parseLocalPresets(input), presets);
  for (const invalid of [undefined, '', input + '|1,2,3,4', '1,2,3,4|1,2,3,4', '1,2,3,4|1,0,3,4|1,2,3,4', '1,2,3,4|1,2,,4|1,2,3,4', '1,2,3,4|1,2,3,4,5|1,2,3,4']) {
    assert.equal(parseLocalPresets(invalid), null);
  }
  assert.deepEqual(await createNutritionStorage(open, { localPresets: presets }).readTargets(), presets);
  const reopened = createNutritionStorage(open);
  assert.deepEqual(await reopened.readTargets(), presets);
  await reopened.saveTargets(defaultTargets);
  assert.deepEqual(await createNutritionStorage(open, { localPresets: presets }).readTargets(), defaultTargets);
});

test('freezes legacy targets before the local migration date and persists explicit dated modes', async (t) => {
  const { open, failNextWrite } = databaseFixture(t);
  const yesterday = '2026-12-30';
  const today = '2026-12-31';
  const tomorrow = '2027-01-01';
  const oldTargets = { rest: [910, 55, 100, 30], workout: [1210, 80, 120, 45] };
  const db = await open();
  await db.execAsync('CREATE TABLE nutrition_targets (id INTEGER PRIMARY KEY, targets TEXT NOT NULL)');
  await db.runAsync('INSERT INTO nutrition_targets VALUES (1, ?)', JSON.stringify(oldTargets));
  const options = { today: () => today, legacyLifting: async () => [yesterday, today], localPresets: defaultTargets };
  const storage = createNutritionStorage(open, options);
  assert.deepEqual(await storage.readTargets(), { rest: oldTargets.rest, weights: oldTargets.workout, cardio: defaultTargets.cardio });
  assert.deepEqual((await storage.readPlanning(yesterday)).day, { mode: 'weights', target: oldTargets.workout });
  assert.deepEqual((await storage.readPlanning(today)).day, { mode: 'rest', target: oldTargets.rest });
  assert.equal((await storage.readPlanning(today)).savedMode, null);
  await storage.saveTargets(defaultTargets);
  assert.deepEqual((await storage.readPlanning(yesterday)).day, { mode: 'weights', target: oldTargets.workout });
  assert.deepEqual((await storage.readPlanning('2026-12-29')).day, { mode: 'rest', target: oldTargets.rest });
  await storage.saveDayMode(yesterday, 'rest');
  await storage.saveDayMode(today, 'weights');
  failNextWrite();
  await assert.rejects(storage.saveDayMode(today, 'cardio'), /failed after writing/);
  await storage.saveDayMode(today, 'cardio');
  const reopened = createNutritionStorage(open, { today: () => tomorrow, legacyLifting: async () => [] });
  assert.deepEqual((await reopened.readPlanning(yesterday)).day, { mode: 'rest', target: defaultTargets.rest });
  assert.equal((await reopened.readPlanning(yesterday)).savedMode, 'rest');
  assert.deepEqual((await reopened.readPlanning(today)).day, { mode: 'cardio', target: defaultTargets.cardio });
  assert.deepEqual((await reopened.readPlanning(tomorrow)).day, { mode: 'rest', target: defaultTargets.rest });
  await reopened.saveDayMode(today, 'weights');
  assert.deepEqual((await reopened.readPlanning(today)).day, { mode: 'weights', target: defaultTargets.weights });
});

test('requires review for local presets when upgrading a log or plan without saved targets', async (t) => {
  const { open } = databaseFixture(t);
  const planned = '2026-12-30';
  const storage = createNutritionStorage(open);
  const db = await storage.prepareDatabase();
  await db.runAsync('INSERT INTO lifting_plans (id, date_key) VALUES (?, ?)', 'plan', planned);
  const localPresets = parseLocalPresets('900,55,100,30|1200,80,120,45|1100,70,120,40');
  const upgraded = createNutritionStorage(open, { today: () => '2026-12-31', localPresets });
  assert.deepEqual(await upgraded.readTargets(), defaultTargets);
  await upgraded.saveTargets(localPresets);
  assert.deepEqual((await upgraded.readPlanning(planned)).day, { mode: 'rest', target: defaultTargets.rest });
  assert.deepEqual((await upgraded.readPlanning('2026-12-31')).day, { mode: 'rest', target: localPresets.rest });
  assert.equal((await upgraded.listPlans(planned)).length, 1);
});

test('keeps the migration cutoff when opening the database crosses midnight', async (t) => {
  const { open } = databaseFixture(t);
  let today = '2026-12-31';
  const storage = createNutritionStorage(async () => {
    today = '2027-01-01';
    return open();
  }, { today: () => today, legacyLifting: async () => ['2026-12-30', '2026-12-31'] });

  await storage.prepareTargets();
  assert.equal((await storage.readPlanning('2026-12-30')).day.mode, 'weights');
  assert.equal((await storage.readPlanning('2026-12-31')).day.mode, 'rest');
});

test('retries failed baseline preparation and reuses a successful preparation', async (t) => {
  const { open } = databaseFixture(t);
  let readsAvailable = false;
  const storage = createNutritionStorage(async () => {
    const db = await open();
    return {
      ...db,
      async getAllAsync(sql, ...args) {
        if (!readsAvailable) throw new Error('Database read unavailable');
        return db.getAllAsync(sql, ...args);
      },
    };
  });

  await assert.rejects(storage.prepareTargets(), /read unavailable/);
  readsAvailable = true;
  await Promise.all([storage.prepareTargets(), storage.prepareTargets()]);
  readsAvailable = false;
  await storage.prepareTargets();
});

test('starts the Nutrition baseline before saving a new lifting plan', async (t) => {
  const { open } = databaseFixture(t);
  let today = '2026-12-31';
  let lifted = [];
  const localPresets = parseLocalPresets('900,55,100,30|1200,80,120,45|1100,70,120,40');
  const storage = createNutritionStorage(open, { today: () => today, localPresets, legacyLifting: async () => lifted });

  await storage.savePlan('plan', today);
  lifted = [today];
  today = '2027-01-01';
  assert.deepEqual(await storage.readPlanning('2026-12-31'), {
    targets: localPresets,
    day: { mode: 'rest', target: localPresets.rest },
    savedMode: null,
  });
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
  const [captured] = await storage.listMeals(first);
  await assert.rejects(storage.updateLog('saved', second, corrected, captured), /unavailable/);
  failNextWrite();
  await assert.rejects(storage.updateLog('saved', first, corrected, captured), /failed after writing/);
  await storage.updateLog('saved', first, corrected, captured);
  assert.deepEqual(await storage.listMeals(first), [{ id: 'saved', ...corrected }]);
  await assert.rejects(storage.updateLog('saved', first, original, captured), /This entry changed/);
  await assert.rejects(storage.removeLog('saved', first, captured), /This entry changed/);
  const [latest] = await storage.listMeals(first);
  failNextWrite();
  await assert.rejects(storage.removeLog('saved', first, latest), /failed after writing/);
  await storage.removeLog('saved', first, latest);
  const reopened = createNutritionStorage(open);
  assert.deepEqual(await reopened.listMeals(first), []);
  assert.deepEqual(await reopened.listMeals(second), [{ id: 'other', ...original }]);
  assert.deepEqual(await reopened.listFavorites(), [{ id: 'saved', ...original }]);
});
