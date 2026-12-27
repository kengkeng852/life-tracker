import { formatNutrient, type Nutrients } from './meal.ts';

export type NutritionTargets = { rest: Nutrients; workout: Nutrients };

export const defaultTargets: NutritionTargets = { rest: [2000, 120, 230, 65], workout: [2300, 140, 270, 75] };

export function validateTargets(targets: NutritionTargets) {
  for (const values of [targets.rest, targets.workout]) {
    if (values.length !== 4 || values.some((value) => !Number.isFinite(value) || value <= 0)) {
      throw new RangeError('Enter a positive amount for each rest and workout target.');
    }
  }
}

export function targetStatus(amount: number, target: number) {
  const difference = target - amount;
  // Keep sub-display differences consistent with the rounded numbers shown on the screen.
  if (Math.abs(difference) < 0.05) return 'Goal met';
  return `${formatNutrient(Math.abs(difference))} ${difference > 0 ? 'left' : 'over'}`;
}
