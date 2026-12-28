const assert = require('node:assert/strict');
const { test } = require('node:test');

const { catalogMeal, findThaiFoods } = require('./thai-foods.ts');
const { foodSourceUrl } = require('./food-source.ts');
const { normalizeMeal, sourceAfterEdit } = require('./meal.ts');

test('finds verified foods through Thai and English terms and does not match a different dish', () => {
  assert.deepEqual(findThaiFoods('  ไก่ ผัดไทย ').map(({ fdcId }) => fdcId), [2708806]);
  assert.deepEqual(findThaiFoods('chicken PAD-THAI').map(({ fdcId }) => fdcId), [2708806]);
  assert.deepEqual(findThaiFoods('น้ำปลา').map(({ fdcId }) => fdcId), [2706457]);
  assert.deepEqual(findThaiFoods('sticky rice').map(({ fdcId }) => fdcId), [2708422]);
  assert.deepEqual(findThaiFoods('ข้าวเหนียวมะม่วง'), []);
  assert.equal(findThaiFoods('').length, 10);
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
