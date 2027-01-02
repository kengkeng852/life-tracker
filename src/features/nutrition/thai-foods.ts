import { foodSourceDataset, type FoodSource } from './food-source.ts';
import { foodRecords } from './food-records.ts';
import { thaiRecipes } from './thai-recipes.ts';
import { weighIngredient, type Meal, type Nutrients } from './meal.ts';

export type CatalogFood = {
  fdcId: number;
  dataset?: FoodSource['dataset'];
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
  // Survey CSV nutrient numbers 208, 203, 205, 204 respectively.
  {
    fdcId: 2708951, name: 'Meatless fried rice', thaiName: 'ข้าวผัดไม่ใส่เนื้อสัตว์',
    nutrients: [174, 3.84, 32.5, 3.19], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708953, name: 'Chicken fried rice', thaiName: 'ข้าวผัดไก่',
    nutrients: [173, 7.28, 27.62, 3.66], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708954, name: 'Pork fried rice', thaiName: 'ข้าวผัดหมู',
    nutrients: [179, 7.56, 27.62, 4.16], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708955, name: 'Beef fried rice', thaiName: 'ข้าวผัดเนื้อ',
    nutrients: [178, 7.86, 27.62, 4.06], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708956, name: 'Shrimp fried rice', thaiName: 'ข้าวผัดกุ้ง',
    nutrients: [166, 6.68, 27.85, 2.97], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2705385, name: 'Whole milk', thaiName: 'นมสดเต็มมันเนย',
    nutrients: [61, 3.27, 4.63, 3.2], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2705863, name: 'Ground pork', thaiName: 'หมูสับ',
    nutrients: [299, 26.92, 0, 21.22], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2706091, name: 'Ground chicken', thaiName: 'ไก่สับ',
    nutrients: [201, 27.14, 0, 10.31], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2705968, name: 'Grilled skinless chicken breast', thaiName: 'อกไก่ย่าง',
    nutrients: [176, 29.62, 0, 5.45], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2706363, name: 'Steamed or boiled shrimp', thaiName: 'กุ้งต้ม',
    nutrients: [90, 17.19, 1.15, 1.28], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2707154, name: 'Boiled or poached egg', thaiName: 'ไข่ต้ม',
    nutrients: [143, 12.4, 0.96, 9.96], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2707158, name: 'Egg fried in oil', thaiName: 'ไข่ดาว',
    nutrients: [192, 11.56, 0.9, 15.81], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2707150, name: 'Oyster sauce', thaiName: 'น้ำมันหอย',
    nutrients: [51, 1.35, 10.92, 0.25], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2707442, name: 'Soy sauce', thaiName: 'ซีอิ๊ว',
    nutrients: [53, 8.14, 4.93, 0.57], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2707537, name: 'Peanut butter', thaiName: 'เนยถั่ว',
    nutrients: [598, 22.21, 22.31, 51.36], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708408, name: 'Cooked white rice', thaiName: 'ข้าวสวย',
    nutrients: [129, 2.67, 27.99, 0.28], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708414, name: 'Cooked brown rice', thaiName: 'ข้าวกล้องสุก',
    nutrients: [123, 2.43, 25.76, 1.11], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2708489, name: 'Oats (raw)', thaiName: 'ข้าวโอ๊ต',
    nutrients: [379, 13.15, 67.7, 6.52], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709184, name: 'Fresh lime juice', thaiName: 'น้ำมะนาว',
    nutrients: [25, 0.42, 8.42, 0.07], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709224, name: 'Banana (raw)', thaiName: 'กล้วยสด',
    nutrients: [97, 0.74, 22.71, 0.28], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709285, name: 'Frozen strawberries', thaiName: 'สตรอว์เบอร์รีแช่แข็ง', aliases: ['strawberry', 'สตรอเบอร์รี่', 'สตรอว์เบอร์รี่'],
    nutrients: [35, 0.43, 9.13, 0.11], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709643, name: 'Broccoli (raw)', thaiName: 'บรอกโคลีสด',
    nutrients: [39, 2.57, 6.27, 0.34], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709660, name: 'Carrot (raw)', thaiName: 'แครอทสด',
    nutrients: [44, 0.87, 9.68, 0.24], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709719, name: 'Tomato (raw)', thaiName: 'มะเขือเทศสด',
    nutrients: [20, 0.82, 4.04, 0.31], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709780, name: 'Basil (raw)', thaiName: 'ใบโหระพาสด',
    nutrients: [23, 3.15, 2.65, 0.64], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709784, name: 'Cucumber (raw)', thaiName: 'แตงกวาสด',
    nutrients: [16, 0.62, 2.95, 0.18], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709786, name: 'Garlic (raw)', thaiName: 'กระเทียมสด',
    nutrients: [143, 6.62, 28.2, 0.38], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709795, name: 'Onion (raw)', thaiName: 'หอมหัวใหญ่สด',
    nutrients: [38, 0.86, 8.46, 0.08], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2709798, name: 'Hot peppers (raw)', thaiName: 'พริกสด',
    nutrients: [34, 1.39, 7.66, 0.4], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2710180, name: 'Vegetable oil', thaiName: 'น้ำมันพืช',
    nutrients: [900, 0, 0, 100], portion: { label: 'reference weight', grams: 100 },
  },
  {
    fdcId: 2710258, name: 'White sugar', thaiName: 'น้ำตาลทรายขาว',
    nutrients: [401, 0, 99.6, 0.32], portion: { label: 'reference weight', grams: 100 },
  },
  ...foodRecords.map<CatalogFood>(([fdcId, name, thaiName, kcal, protein, carbs, fat]) => ({
    fdcId, name, thaiName, nutrients: [kcal, protein, carbs, fat],
    dataset: fdcId < 1000000 ? 'usda-sr-legacy' : foodSourceDataset,
    portion: { label: 'reference weight', grams: 100 },
  })),
];

function searchText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/กระเพรา/g, 'กะเพรา')
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

const byId = new Map(foods.map(food => [food.fdcId, food]));
const recipes = thaiRecipes.map(([thaiName, name, portions]) => ({
  thaiName, name, portions,
  search: searchText([thaiName, name, thaiName.includes('กะเพรา') ? 'krapao kaprao krapow kra pao' : ''].join(' ')),
}));

export function findThaiRecipes(query: string) {
  const words = query.trim().split(/\s+/).map(searchText);
  return recipes.filter(recipe => words.every(word => recipe.search.includes(word)));
}

export function recipeParts(recipe: typeof recipes[number]) {
  return recipe.portions.map(([id, grams]) => {
    const food = byId.get(id);
    if (!food) throw new Error('Missing recipe ingredient ' + id);
    return { name: food.thaiName, nutrients: food.nutrients, referenceGrams: 100, grams };
  });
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
    source: { dataset: food.dataset ?? foodSourceDataset, fdcId: food.fdcId, grams, edited: false },
  };
}
