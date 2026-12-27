export const nutrientLabels = ['Energy (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)'] as const;

export type Nutrients = [calories: number, protein: number, carbs: number, fat: number];
export type Meal = { name: string; nutrients: Nutrients };
export type MealEntry = Meal & { id: string };

export function normalizeMeal({ name, nutrients }: Meal): Meal {
  const title = name.trim();
  if (!title || title.length > 64) throw new RangeError('Enter a meal name of 1 to 64 characters.');
  if (nutrients.length !== 4 || nutrients.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Enter four non-negative nutrient amounts.');
  }
  return { name: title, nutrients };
}

export function readNutrients(values: string[]): Nutrients {
  const [energy, protein, carbs, fat] = values.map((value) => {
    const number = value.trim().replace(',', '.');
    return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(number) ? Number(number) : NaN;
  });
  return [energy, protein, carbs, fat];
}

export function formatNutrient(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}
