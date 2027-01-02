export const foodSourceDataset = 'usda-fndds-2021-2023';

export type FoodSource = {
  dataset: typeof foodSourceDataset | 'usda-sr-legacy';
  fdcId: number;
  grams: number;
  edited: boolean;
};

export function isFoodSource(value: unknown): value is FoodSource {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { dataset, fdcId, grams, edited } = value as Record<string, unknown>;
  return Object.keys(value).length === 4 && (dataset === foodSourceDataset || dataset === 'usda-sr-legacy')
    && typeof fdcId === 'number' && Number.isSafeInteger(fdcId) && fdcId > 0
    && typeof grams === 'number' && Number.isFinite(grams) && grams > 0 && typeof edited === 'boolean';
}

export function foodSourceUrl(fdcId: number) {
  return `https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients` as const;
}
