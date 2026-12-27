import { parseLocalDate } from '../dates/local-date.ts';
import { normalizeIngredient, normalizeMeal, type Ingredient, type Meal, type MealEntry, type SavedIngredient } from '../features/nutrition/meal.ts';
import { defaultTargets, validateTargets, type NutritionTargets } from '../features/nutrition/targets.ts';
import { newPlannerId, preparePlannerTable, type PlannerDatabase } from './planner-database.ts';

type StoredMeal = { id: string; meal: string };
export type LiftingPlan = { id: string; dateKey: string };
export class NutritionNameConflictError extends RangeError {}

function readMeals(rows: StoredMeal[]): MealEntry[] {
  return rows.map(({ id, meal }) => ({ ...(JSON.parse(meal) as Meal), id }));
}

export function createNutritionStorage(open: () => Promise<PlannerDatabase>) {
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

  return {
    prepareDatabase: database,
    async newId() { return newPlannerId(await database()); },
    async listMeals(dateKey: string) {
      return readMeals(await (await database()).getAllAsync<StoredMeal>(
        'SELECT id, meal FROM meal_logs WHERE date_key = ? ORDER BY rowid DESC', dateKey));
    },
    async listFavorites() {
      return readMeals(await (await database()).getAllAsync<StoredMeal>(
        'SELECT id, meal FROM meal_favorites ORDER BY name_key'));
    },
    async listIngredients(): Promise<SavedIngredient[]> {
      const rows = await (await database()).getAllAsync<{ id: string; ingredient: string }>(
        'SELECT id, ingredient FROM food_ingredients ORDER BY name_key');
      return rows.map(({ id, ingredient }) => ({ ...(JSON.parse(ingredient) as Ingredient), id }));
    },
    async readTargets(): Promise<NutritionTargets> {
      const [row] = await (await database()).getAllAsync<{ targets: string }>('SELECT targets FROM nutrition_targets WHERE id = 1');
      return row ? JSON.parse(row.targets) as NutritionTargets : defaultTargets;
    },
    async saveTargets(targets: NutritionTargets) {
      validateTargets(targets);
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
      const db = await database();
      const { changes } = await db.runAsync(`
        INSERT INTO lifting_plans (id, date_key)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM lifting_plans WHERE date_key = ? AND id <> ?)
        ON CONFLICT (id) DO UPDATE SET date_key = excluded.date_key
      `, id, dateKey, dateKey, id);
      if (changes === 0) throw new RangeError('Lifting is already planned for that date.');
    },
    async removePlan(id: string) {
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
    async updateLog(id: string, dateKey: string, meal: Meal) {
      const values = normalizeMeal(meal);
      const { changes } = await (await database()).runAsync(
        "UPDATE meal_logs SET meal = ? WHERE id = ? ->> '$' AND date_key = ?", JSON.stringify(values), JSON.stringify(id), dateKey);
      if (changes === 0) throw new RangeError('This meal entry is unavailable.');
    },
    async removeLog(id: string, dateKey: string) {
      await (await database()).runAsync("DELETE FROM meal_logs WHERE id = ? ->> '$' AND date_key = ?", JSON.stringify(id), dateKey);
    },
  };
}
