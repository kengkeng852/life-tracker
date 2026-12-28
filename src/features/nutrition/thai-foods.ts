import { foodSourceDataset, type FoodSource } from './food-source.ts';
import { weighIngredient, type Meal, type Nutrients } from './meal.ts';

export type CatalogFood = {
  fdcId: number;
  name: string;
  thaiName: string;
  aliases?: readonly string[];
  nutrients: Nutrients;
  portion: { label: string; grams: number };
};

export type CatalogMeal = Meal & { source: FoodSource };

// USDA FoodData Central, FNDDS 2021–2023, published 2024-10-31 (CC0).
// Nutrient IDs per 100 g: energy 1008, protein 1003, carbohydrate 1005, fat 1004.
const foods: readonly CatalogFood[] = [
  {
    fdcId: 2708805, name: 'Pad Thai (meatless)', thaiName: 'ผัดไทยไม่ใส่เนื้อสัตว์',
    nutrients: [165, 5.79, 16.3, 9.2], portion: { label: '1 cup', grams: 200 },
  },
  {
    fdcId: 2708806, name: 'Pad Thai with chicken', thaiName: 'ผัดไทยไก่',
    nutrients: [154, 8.13, 14.4, 7.5], portion: { label: '1 cup', grams: 200 },
  },
  {
    fdcId: 2708807, name: 'Pad Thai with seafood', thaiName: 'ผัดไทยทะเล',
    nutrients: [147, 6.84, 15, 6.82], portion: { label: '1 cup', grams: 200 },
  },
  {
    fdcId: 2708808, name: 'Pad Thai with meat', thaiName: 'ผัดไทยใส่เนื้อสัตว์',
    nutrients: [160, 8.18, 14.7, 7.92], portion: { label: '1 cup', grams: 200 },
  },
  {
    fdcId: 2708422, name: 'White glutinous rice (cooked)', thaiName: 'ข้าวเหนียวขาวสุก', aliases: ['sticky rice'],
    nutrients: [96, 2.01, 21, 0.19], portion: { label: '1 cup, cooked', grams: 174 },
  },
  {
    fdcId: 2708356, name: 'Rice noodles (cooked)', thaiName: 'เส้นก๋วยเตี๋ยวสุก',
    nutrients: [107, 1.78, 23.9, 0.2], portion: { label: '1 cup, cooked', grams: 175 },
  },
  {
    fdcId: 2706457, name: 'Fish sauce', thaiName: 'น้ำปลา', aliases: ['nam pla'],
    nutrients: [35, 5.06, 3.64, 0.01], portion: { label: '1 tablespoon', grams: 16 },
  },
  {
    fdcId: 2707568, name: 'Coconut milk (for cooking)', thaiName: 'กะทิสำหรับปรุงอาหาร',
    nutrients: [230, 2.29, 5.54, 23.8], portion: { label: '1 fl oz', grams: 30 },
  },
  {
    fdcId: 2709242, name: 'Mango (raw)', thaiName: 'มะม่วงสด',
    nutrients: [60, 0.82, 15, 0.38], portion: { label: '1 cup', grams: 165 },
  },
  {
    fdcId: 2709246, name: 'Papaya (raw)', thaiName: 'มะละกอสด',
    nutrients: [43, 0.47, 10.8, 0.26], portion: { label: '1 cup, mashed', grams: 230 },
  },
];

function searchText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

const searchableFoods = foods.map((food) => ({
  food, names: [food.name, food.thaiName, ...(food.aliases ?? [])].map(searchText),
}));

export function findThaiFoods(query: string) {
  const words = query.trim().split(/\s+/).map(searchText).filter(Boolean);
  return searchableFoods.filter(({ names }) => words.every((word) => names.some((name) => name.includes(word)))).map(({ food }) => food);
}

export function catalogMeal(food: CatalogFood, grams: number): CatalogMeal {
  return {
    name: food.name,
    nutrients: weighIngredient({ name: food.name, referenceGrams: 100, nutrients: food.nutrients }, grams),
    source: { dataset: foodSourceDataset, fdcId: food.fdcId, grams, edited: false },
  };
}
