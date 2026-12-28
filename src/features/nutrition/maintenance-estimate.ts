import { type Nutrients } from './meal.ts';
import { nutritionModes, type NutritionTargets } from './targets.ts';

export const activityLevels = {
  inactive: 'Inactive',
  low: 'Low active',
  active: 'Active',
  veryActive: 'Very active',
} as const;
export type ActivityLevel = keyof typeof activityLevels;
export type EquationSex = 'female' | 'male';

// NASEM, Dietary Reference Intakes for Energy (2023), Table 5-16.
// Coefficients for the constant, age in years, height in cm, and weight in kg.
const equations = {
  female: {
    inactive: [584.90, -7.01, 5.72, 11.71],
    low: [575.77, -7.01, 6.60, 12.14],
    active: [710.25, -7.01, 6.54, 12.34],
    veryActive: [511.83, -7.01, 9.07, 12.56],
  },
  male: {
    inactive: [753.07, -10.83, 6.50, 14.10],
    low: [581.47, -10.83, 8.30, 14.94],
    active: [1004.82, -10.83, 6.52, 15.91],
    veryActive: [-517.88, -10.83, 15.61, 19.11],
  },
} as const;

type EstimateInputs = { age: number; heightCm: number; weightKg: number; sex: EquationSex | null; activity: ActivityLevel | null };

function inRange(value: number, minimum: number, maximum: number) {
  return Number.isFinite(value) && value >= minimum && value <= maximum;
}

function estimateRange(value: number) {
  return inRange(value, 800, 10000);
}

export function estimateMaintenance({ age, heightCm, weightKg, sex, activity }: EstimateInputs) {
  if (!Number.isInteger(age) || !inRange(age, 19, 120)) throw new RangeError('Enter a whole age from 19 to 120 years.');
  if (!inRange(heightCm, 100, 250)) throw new RangeError('Enter a height from 100 to 250 cm.');
  if (!inRange(weightKg, 30, 350)) throw new RangeError('Enter a weight from 30 to 350 kg.');
  if (sex !== 'female' && sex !== 'male') throw new RangeError('Choose a sex category for the equation.');
  if (!activity || !Object.hasOwn(activityLevels, activity)) throw new RangeError('Choose a usual activity level.');

  const [constant, ageCoefficient, heightCoefficient, weightCoefficient] = equations[sex][activity];
  const calories = constant + ageCoefficient * age + heightCoefficient * heightCm + weightCoefficient * weightKg;
  if (!estimateRange(calories)) throw new RangeError('This estimate falls outside the calculator’s range. Review your entries or set targets manually.');
  return Math.round(calories);
}

function presetFor(calories: number): Nutrients {
  // Percentages of energy. Protein and carbs supply 4 kcal/g and fat supplies 9 kcal/g.
  const grams = (fraction: number, kcalPerGram: number) => Math.round(calories * fraction / kcalPerGram * 10) / 10;
  return [calories, grams(0.20, 4), grams(0.50, 4), grams(0.30, 9)];
}

export function suggestPresetSplit(maintenance: number, previous: NutritionTargets, weightsDays: number, cardioDays: number) {
  const restDays = 7 - weightsDays - cardioDays;
  if (!Number.isInteger(weightsDays) || !Number.isInteger(cardioDays) || weightsDays < 0 || cardioDays < 0 || restDays < 0) {
    throw new RangeError('Enter whole Weights and Run / incline walk days totaling 0 to 7.');
  }
  if (!estimateRange(maintenance)) throw new RangeError('Recalculate the maintenance estimate.');
  if (nutritionModes.some((mode) => !estimateRange(previous[mode][0]))) {
    throw new RangeError('Review the three draft energy targets before calculating a split.');
  }

  const average = (previous.rest[0] * restDays + previous.weights[0] * weightsDays + previous.cardio[0] * cardioDays) / 7;
  const shift = maintenance - average;
  const [rest, weights, cardio] = nutritionModes.map((mode) => Math.round(previous[mode][0] + shift));
  if (![rest, weights, cardio].every(estimateRange)) {
    throw new RangeError('The calorie differences between presets are too large for this estimate. Review the draft targets.');
  }
  return { restDays, targets: { rest: presetFor(rest), weights: presetFor(weights), cardio: presetFor(cardio) } };
}
