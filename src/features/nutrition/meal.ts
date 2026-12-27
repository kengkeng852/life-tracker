export const nutrientLabels = ['Energy (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)'] as const;

export type Nutrients = [calories: number, protein: number, carbs: number, fat: number];
export type Meal = { name: string; nutrients: Nutrients };
export type MealEntry = Meal & { id: string };
export type Ingredient = Meal & { referenceGrams: number };
export type SavedIngredient = Ingredient & { id: string };

export function normalizeMeal({ name, nutrients }: Meal): Meal {
  const title = name.trim();
  if (!title || title.length > 64) throw new RangeError('Enter a meal name of 1 to 64 characters.');
  if (nutrients.length !== 4 || nutrients.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Enter four non-negative nutrient amounts.');
  }
  return { name: title, nutrients };
}

export function readDecimal(value: string) {
  const number = value.trim().replace(',', '.');
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(number) ? Number(number) : NaN;
}

export function readNutrients(values: string[]): Nutrients {
  const [energy, protein, carbs, fat] = values.map(readDecimal);
  return [energy, protein, carbs, fat];
}

export function normalizeIngredient(ingredient: Ingredient): Ingredient {
  const { referenceGrams } = ingredient;
  if (!Number.isFinite(referenceGrams) || referenceGrams <= 0) throw new RangeError('Enter a reference weight greater than zero.');
  return { ...normalizeMeal(ingredient), referenceGrams };
}

export function weighIngredient(ingredient: Ingredient, grams: number): Nutrients {
  if (!Number.isFinite(grams) || grams <= 0) throw new RangeError('Enter an amount greater than zero.');
  const { nutrients: [energy, protein, carbs, fat], referenceGrams } = normalizeIngredient(ingredient);
  const ratio = grams / referenceGrams;
  const nutrients: Nutrients = [energy * ratio, protein * ratio, carbs * ratio, fat * ratio];
  if (!nutrients.every(Number.isFinite)) throw new RangeError('Enter a smaller ingredient amount.');
  return nutrients;
}

export function formatNutrient(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}
