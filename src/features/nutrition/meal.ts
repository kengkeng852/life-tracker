import { isFoodSource, type FoodSource } from './food-source.ts';

export const nutrientLabels = ['Energy (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)'] as const;

export type Nutrients = [calories: number, protein: number, carbs: number, fat: number];
export type Meal = { name: string; nutrients: Nutrients; parts?: RecipePart[]; source?: FoodSource };
export type MealEntry = Meal & { id: string };
export type Ingredient = Pick<Meal, 'name' | 'nutrients'> & { referenceGrams: number };
export type SavedIngredient = Ingredient & { id: string };
export type RecipePart = Ingredient & { grams: number };

export function normalizeMeal({ name, nutrients, parts, source }: Meal): Meal {
  const title = name.trim();
  if (!title || title.length > 64) throw new RangeError('Enter a meal name of 1 to 64 characters.');
  const totals = parts ? recipeNutrients(parts) : nutrients;
  if (totals.length !== 4 || totals.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Enter four non-negative nutrient amounts.');
  }
  if (source !== undefined && (parts || !isFoodSource(source))) throw new RangeError('Invalid food source.');
  return { name: title, nutrients: totals, ...(parts && { parts }), ...(source && { source }) };
}

export function sourceAfterEdit(original: Meal, name: string, nutrients: Nutrients): FoodSource | undefined {
  const { source } = original;
  if (!source) return;
  const edited = source.edited || name.trim() !== original.name || nutrients.some((amount, index) => amount !== original.nutrients[index]);
  return { ...source, edited };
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
  return { ...normalizeMeal({ name: ingredient.name, nutrients: ingredient.nutrients }), referenceGrams };
}

export function weighIngredient(ingredient: Ingredient, grams: number): Nutrients {
  if (!Number.isFinite(grams) || grams <= 0) throw new RangeError('Enter an amount greater than zero.');
  const { nutrients: [energy, protein, carbs, fat], referenceGrams } = normalizeIngredient(ingredient);
  const ratio = grams / referenceGrams;
  const nutrients: Nutrients = [energy * ratio, protein * ratio, carbs * ratio, fat * ratio];
  if (!nutrients.every(Number.isFinite)) throw new RangeError('Enter a smaller ingredient amount.');
  return nutrients;
}

export function sumNutrients(values: Nutrients[]): Nutrients {
  return values.reduce<Nutrients>(([energy, protein, carbs, fat], entry) =>
    [energy + entry[0], protein + entry[1], carbs + entry[2], fat + entry[3]], [0, 0, 0, 0]);
}

export function recipeNutrients(parts: RecipePart[]): Nutrients {
  return sumNutrients(parts.map((part) => weighIngredient(part, part.grams)));
}

export function formatNutrient(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}
