import { localDateKey, parseLocalDate } from '../dates/local-date.ts';
import { normalizeIngredient, normalizeMeal, type Ingredient, type Meal, type MealEntry, type SavedIngredient } from '../features/nutrition/meal.ts';
import {
  defaultTargets, isNutritionMode, legacyBaseline, validateTargets,
  type DayTarget, type LegacyNutritionTargets, type NutritionMode, type NutritionTargets, type TargetBaseline,
} from '../features/nutrition/targets.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

type StoredMeal = { id: string; meal: string };
export type LiftingPlan = { id: string; dateKey: string };
export class NutritionNameConflictError extends RangeError {}
export class NutritionEntryChangedError extends RangeError {}

function readMeals(rows: StoredMeal[]): MealEntry[] {
  return rows.map(({ id, meal }) => ({ ...(JSON.parse(meal) as Meal), id }));
}

function recentMealKey({ name, nutrients, parts, source }: Meal) {
  return JSON.stringify([
    name, nutrients,
    parts?.map(({ name, nutrients, referenceGrams, grams }) => [name, nutrients, referenceGrams, grams]),
    source && [source.dataset, source.fdcId, source.grams, source.edited],
  ]);
}

type TargetOptions = {
  localPresets?: NutritionTargets | null;
  today?: () => string;
  legacyLifting?: () => Promise<string[]>;
};

export function createNutritionStorage(open: () => Promise<PlannerDatabase>, {
  localPresets, today = () => localDateKey(new Date()), legacyLifting = async () => [],
}: TargetOptions = {}) {
  const database = preparePlannerTable(open, `
    CREATE TABLE IF NOT EXISTS meal_favorites (
      id TEXT PRIMARY KEY NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      meal TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS food_ingredients (
      id TEXT PRIMARY KEY NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      ingredient TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nutrition_targets (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      targets TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nutrition_target_baseline (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      baseline TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nutrition_day_modes (
      date_key TEXT PRIMARY KEY NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('rest', 'weights', 'cardio'))
    );
    CREATE TABLE IF NOT EXISTS lifting_plans (
      id TEXT PRIMARY KEY NOT NULL,
      date_key TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS meal_logs (
      id TEXT PRIMARY KEY NOT NULL,
      date_key TEXT NOT NULL,
      meal TEXT NOT NULL,
      favorite_name_key TEXT
    );
    CREATE INDEX IF NOT EXISTS meal_logs_by_day ON meal_logs (date_key);
    CREATE TRIGGER IF NOT EXISTS save_meal_favorite AFTER INSERT ON meal_logs
    WHEN NEW.favorite_name_key IS NOT NULL
    BEGIN
      INSERT INTO meal_favorites (id, name_key, meal) VALUES (NEW.id, NEW.favorite_name_key, NEW.meal);
    END;
  `);

  let targetsReady: Promise<void> | undefined;
  let targetCutoff: string | undefined;
  const mealSnapshots = new WeakMap<MealEntry, string>();

  function mealSnapshot(expected: MealEntry) {
    return mealSnapshots.get(expected) ?? JSON.stringify(normalizeMeal(expected));
  }

  function prepareTargets() {
    targetCutoff ??= today();
    targetsReady ??= initializeTargets(targetCutoff).catch((error: unknown) => {
      targetsReady = undefined;
      throw error;
    });
    return targetsReady;
  }

  async function initializeTargets(before: string) {
    const db = await database();
    const [row] = await db.getAllAsync<{ baseline: string }>('SELECT baseline FROM nutrition_target_baseline WHERE id = 1');
    if (row) return;
    const [existing] = await db.getAllAsync<{ targets: string | null; usedNutrition: number }>(`
      SELECT (SELECT targets FROM nutrition_targets WHERE id = 1) AS targets,
        EXISTS (SELECT 1 FROM meal_logs UNION ALL SELECT 1 FROM meal_favorites
          UNION ALL SELECT 1 FROM food_ingredients UNION ALL SELECT 1 FROM lifting_plans) AS usedNutrition
    `);
    const saved = existing.targets ? JSON.parse(existing.targets) as LegacyNutritionTargets | NutritionTargets : null;
    const lifted = await legacyLifting();
    const baseline = saved && 'weights' in saved
      ? { defaults: saved, legacy: null }
      : saved || existing.usedNutrition || lifted.length
        ? legacyBaseline(before, saved, lifted)
        : { defaults: localPresets ?? defaultTargets, legacy: null };
    await db.runAsync('INSERT INTO nutrition_target_baseline (id, baseline) VALUES (1, ?) ON CONFLICT (id) DO NOTHING', JSON.stringify(baseline));
  }

  async function readPlanning(dateKey: string) {
    await prepareTargets();
    const [row] = await (await database()).getAllAsync<{ baseline: string; targets: string | null; mode: NutritionMode | null }>(`
      SELECT baseline, (SELECT targets FROM nutrition_targets WHERE id = 1) AS targets,
        (SELECT mode FROM nutrition_day_modes WHERE date_key = ?) AS mode
      FROM nutrition_target_baseline WHERE id = 1
    `, dateKey);
    const baseline = JSON.parse(row.baseline) as TargetBaseline;
    const saved = row.targets ? JSON.parse(row.targets) as LegacyNutritionTargets | NutritionTargets : null;
    const targets = saved && 'weights' in saved ? saved : baseline.defaults;
    const { legacy } = baseline;
    let day: DayTarget = { mode: row.mode ?? 'rest', target: targets[row.mode ?? 'rest'] };
    if (!row.mode && legacy && dateKey && dateKey < legacy.before) {
      day = legacy.lifted.includes(dateKey)
        ? { mode: 'weights', target: legacy.targets.workout }
        : { mode: 'rest', target: legacy.targets.rest };
    }
    return { targets, day, savedMode: row.mode };
  }

  return {
    prepareDatabase: database,
    prepareTargets,
    readPlanning,
    async newId() { return newPlannerId(await database()); },
    async listMeals(dateKey: string) {
      const rows = await (await database()).getAllAsync<StoredMeal>(
        'SELECT id, meal FROM meal_logs WHERE date_key = ? ORDER BY rowid DESC', dateKey);
      const meals = readMeals(rows);
      meals.forEach((entry, index) => mealSnapshots.set(entry, rows[index].meal));
      return meals;
    },
    async listFavorites() {
      return readMeals(await (await database()).getAllAsync<StoredMeal>(
        'SELECT id, meal FROM meal_favorites ORDER BY name_key'));
    },
    async listRecentMeals() {
      const db = await database();
      const recent: MealEntry[] = [];
      const seen = new Set<string>();
      const pageSize = 32;
      let before: number | undefined;
      do {
        // Page by insertion order so a backdated log still counts as recent.
        const rows: (StoredMeal & { rowid: number })[] = before === undefined
          ? await db.getAllAsync('SELECT rowid, id, meal FROM meal_logs ORDER BY rowid DESC LIMIT ?', pageSize)
          : await db.getAllAsync('SELECT rowid, id, meal FROM meal_logs WHERE rowid < ? ORDER BY rowid DESC LIMIT ?', before, pageSize);
        for (const entry of readMeals(rows)) {
          const key = recentMealKey(entry);
          if (seen.has(key)) continue;
          seen.add(key);
          recent.push(entry);
          if (recent.length === 6) return recent;
        }
        before = rows.length === pageSize ? rows[rows.length - 1].rowid : undefined;
      } while (before !== undefined);
      return recent;
    },
    async listIngredients(): Promise<SavedIngredient[]> {
      const rows = await (await database()).getAllAsync<{ id: string; ingredient: string }>(
        'SELECT id, ingredient FROM food_ingredients ORDER BY name_key');
      return rows.map(({ id, ingredient }) => ({ ...(JSON.parse(ingredient) as Ingredient), id }));
    },
    async readTargets(): Promise<NutritionTargets> {
      return (await readPlanning('')).targets;
    },
    async saveDayMode(dateKey: string, mode: NutritionMode) {
      if (!parseLocalDate(dateKey) || !isNutritionMode(mode)) throw new RangeError('Choose a valid date and nutrition mode.');
      await prepareTargets();
      await (await database()).runAsync(`
        INSERT INTO nutrition_day_modes (date_key, mode) VALUES (?, ?)
        ON CONFLICT (date_key) DO UPDATE SET mode = excluded.mode
      `, dateKey, mode);
    },
    async saveTargets(targets: NutritionTargets) {
      validateTargets(targets);
      await prepareTargets();
      await (await database()).runAsync(`
        INSERT INTO nutrition_targets (id, targets) VALUES (1, ?)
        ON CONFLICT (id) DO UPDATE SET targets = excluded.targets
      `, JSON.stringify(targets));
    },
    async listPlans(firstDay: string, lastDay = firstDay) {
      return (await database()).getAllAsync<LiftingPlan>(
        'SELECT id, date_key AS dateKey FROM lifting_plans WHERE date_key BETWEEN ? AND ? ORDER BY date_key', firstDay, lastDay);
    },
    async savePlan(id: string, dateKey: string) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Enter a date in YYYY-MM-DD format.');
      await prepareTargets();
      const db = await database();
      const { changes } = await db.runAsync(`
        INSERT INTO lifting_plans (id, date_key)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM lifting_plans WHERE date_key = ? AND id <> ?)
        ON CONFLICT (id) DO UPDATE SET date_key = excluded.date_key
      `, id, dateKey, dateKey, id);
      if (changes === 0) throw new RangeError('Lifting is already planned for that date.');
    },
    async removePlan(id: string) {
      await prepareTargets();
      await (await database()).runAsync('DELETE FROM lifting_plans WHERE id = ?', id);
    },
    async saveIngredient(id: string, ingredient: Ingredient) {
      const values = normalizeIngredient(ingredient);
      const db = await database();
      const nameKey = JSON.stringify(values.name.normalize('NFC').toLowerCase());
      const { changes } = await db.runAsync(`
        INSERT INTO food_ingredients (id, name_key, ingredient)
        SELECT ?, ? ->> '$', ? WHERE NOT EXISTS (SELECT 1 FROM food_ingredients WHERE name_key = ? ->> '$' AND id <> ?)
        ON CONFLICT (id) DO NOTHING
      `, id, nameKey, JSON.stringify(values), nameKey, id);
      if (changes === 0 && !(await db.getAllAsync('SELECT 1 FROM food_ingredients WHERE id = ?', id)).length) {
        throw new NutritionNameConflictError('An ingredient with that name already exists.');
      }
    },
    async log(id: string, dateKey: string, meal: Meal, favorite: boolean) {
      if (!parseLocalDate(dateKey)) throw new RangeError('Choose a valid meal date.');
      const values = normalizeMeal(meal);
      const nameKey = favorite ? values.name.normalize('NFC').toLowerCase() : '';
      const db = await database();
      const { changes } = await db.runAsync(`
        INSERT INTO meal_logs (id, date_key, meal, favorite_name_key)
        SELECT ?, ?, ?, NULLIF(? ->> '$', '')
        WHERE NOT EXISTS (SELECT 1 FROM meal_favorites WHERE name_key = ? ->> '$' AND id <> ?)
        ON CONFLICT (id) DO NOTHING
      `, id, dateKey, JSON.stringify(values), JSON.stringify(nameKey), JSON.stringify(nameKey), id);
      if (changes === 0 && !(await db.getAllAsync('SELECT 1 FROM meal_logs WHERE id = ?', id)).length) {
        throw new NutritionNameConflictError('A favorite with that name already exists.');
      }
    },
    async updateLog(id: string, dateKey: string, meal: Meal, expected: MealEntry) {
      const values = JSON.stringify(normalizeMeal(meal));
      const db = await database();
      const key = JSON.stringify(id);
      const { changes } = await db.runAsync(
        "UPDATE meal_logs SET meal = ? WHERE id = ? ->> '$' AND date_key = ? AND meal = ?",
        values, key, dateKey, mealSnapshot(expected));
      if (changes > 0) return;
      const [current] = await db.getAllAsync<{ meal: string }>(
        "SELECT meal FROM meal_logs WHERE id = ? ->> '$' AND date_key = ?", key, dateKey);
      if (current?.meal === values) return;
      throw new NutritionEntryChangedError(current ? 'This entry changed. Reopen it to see the latest values.' : 'This meal entry is unavailable.');
    },
    async removeLog(id: string, dateKey: string, expected: MealEntry) {
      const db = await database();
      const key = JSON.stringify(id);
      const { changes } = await db.runAsync(
        "DELETE FROM meal_logs WHERE id = ? ->> '$' AND date_key = ? AND meal = ?",
        key, dateKey, mealSnapshot(expected));
      if (changes === 0 && (await db.getAllAsync(
        "SELECT 1 FROM meal_logs WHERE id = ? ->> '$' AND date_key = ?", key, dateKey)).length) {
        throw new NutritionEntryChangedError('This entry changed. Reopen it to see the latest values.');
      }
    },
  };
}
