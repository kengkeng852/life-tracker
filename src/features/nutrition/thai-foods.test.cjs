const assert = require('node:assert/strict');
const { test } = require('node:test');

const { catalogMeal, findThaiFoods, findThaiRecipes, recipeParts } = require('./thai-foods.ts');
const { foodSourceUrl } = require('./food-source.ts');
const { normalizeMeal, sourceAfterEdit } = require('./meal.ts');

test('all 500 choices resolve and retain correct sources or recipe weights', () => {
  const foods = findThaiFoods('');
  const recipes = findThaiRecipes('');
  assert.equal(foods.length, 443);
  assert.equal(recipes.length, 57);
  assert.equal(new Set(recipes.map(r => r.thaiName)).size, 57);
  for (const food of foods) {
    assert.ok(/[ก-๙]/.test(food.thaiName));
    const logged = normalizeMeal(catalogMeal(food, 100));
    assert.deepEqual(logged.nutrients, food.nutrients);
  }
  const breast = catalogMeal(findThaiFoods('อกไก่ดิบ')[0], 150);
  assert.equal(breast.source.dataset, 'usda-sr-legacy');
  assert.equal(breast.nutrients[0], 180);
  for (const recipe of recipes) {
    const parts = recipeParts(recipe);
    const meal = normalizeMeal({ name: recipe.thaiName, parts });
    assert.ok(meal.nutrients[0] > 0);
    assert.ok(parts.length >= 3);
  }
  assert.equal(findThaiRecipes('กระเพรา หมู')[0].thaiName, 'ข้าวกะเพราหมูสับ');
  assert.equal(findThaiRecipes('krapao')[0].thaiName, 'ข้าวกะเพราหมูสับ');
});

test('finds verified foods through Thai and English terms and does not match a different dish', () => {
  assert.deepEqual(findThaiFoods('  ไก่ ผัดไทย ').map(({ fdcId }) => fdcId), [2708806]);
  assert.deepEqual(findThaiFoods('chicken PAD-THAI').map(({ fdcId }) => fdcId), [2708806]);
  assert.deepEqual(findThaiFoods('น้ำปลา').map(({ fdcId }) => fdcId), [2706457]);
  assert.deepEqual(findThaiFoods('sticky rice').map(({ fdcId }) => fdcId), [2708422]);
  assert.deepEqual(findThaiFoods('ข้าวเหนียวมะม่วง'), []);
  const foods = findThaiFoods('');
  assert.equal(new Set(foods.map(food => food.fdcId)).size, foods.length);
  assert.equal(findThaiFoods('ข้าวผัดกุ้ง')[0].name, 'Shrimp fried rice');
  assert.equal(findThaiFoods('strawberry')[0].fdcId, 2709285);
  assert.equal(catalogMeal(findThaiFoods('เนยถั่ว')[0], 50).nutrients[0], 299);
});

test('scales source and custom portions and preserves the source through normalization', () => {
  const [food] = findThaiFoods('ผัดไทยไก่');
  assert.deepEqual(food.portion, { label: '1 cup', grams: 200 });
  const meal = catalogMeal(food, food.portion.grams);
  assert.deepEqual(normalizeMeal(meal), {
    name: 'Pad Thai with chicken', nutrients: [308, 16.26, 28.8, 15],
    source: { dataset: 'usda-fndds-2021-2023', fdcId: 2708806, grams: 200, edited: false },
  });
  const custom = catalogMeal(food, 50);
  assert.deepEqual(custom.nutrients, [77, 4.065, 7.2, 3.75]);
  assert.equal(custom.source.grams, 50);
  assert.equal(foodSourceUrl(custom.source.fdcId), 'https://fdc.nal.usda.gov/food-details/2708806/nutrients');
  assert.throws(() => catalogMeal(food, 0), /greater than zero/);
  assert.throws(() => catalogMeal(food, NaN), /greater than zero/);
  assert.throws(() => normalizeMeal({ ...meal, source: { ...meal.source, fdcId: -1 } }), /food source/);
});

test('marks catalog edits and leaves a manual meal without attribution', () => {
  const [food] = findThaiFoods('papaya');
  const meal = catalogMeal(food, 100);
  assert.equal(sourceAfterEdit(meal, ` ${meal.name} `, meal.nutrients).edited, false);
  assert.equal(sourceAfterEdit(meal, 'My papaya', meal.nutrients).edited, true);
  assert.equal(sourceAfterEdit(meal, meal.name, [55, 0.47, 10.8, 0.26]).edited, true);
  const corrected = { ...meal, source: { ...meal.source, edited: true } };
  assert.equal(sourceAfterEdit(corrected, corrected.name, corrected.nutrients).edited, true);
  assert.equal(sourceAfterEdit({ name: 'Manual', nutrients: [0, 0, 0, 0] }, 'Manual', [1, 0, 0, 0]), undefined);
});
