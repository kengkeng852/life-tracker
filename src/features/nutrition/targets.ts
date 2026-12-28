import { formatNutrient, readNutrients, type Nutrients } from './meal.ts';

export const nutritionModes = ['rest', 'weights', 'cardio'] as const;
export const nutritionModeLabels = { rest: 'Rest', weights: 'Weights', cardio: 'Run / incline walk' };
export type NutritionMode = typeof nutritionModes[number];
export type NutritionTargets = Record<NutritionMode, Nutrients>;
export type LegacyNutritionTargets = { rest: Nutrients; workout: Nutrients };
export type TargetBaseline = {
  defaults: NutritionTargets;
  legacy: { before: string; targets: LegacyNutritionTargets; lifted: string[] } | null;
};
export type DayTarget = { mode: NutritionMode; target: Nutrients };

const previousDefaults: LegacyNutritionTargets = { rest: [2000, 120, 230, 65], workout: [2300, 140, 270, 75] };
export const defaultTargets: NutritionTargets = { rest: previousDefaults.rest, weights: previousDefaults.workout, cardio: [2150, 130, 250, 70] };

export function isNutritionMode(value: unknown): value is NutritionMode {
  return nutritionModes.some((mode) => mode === value);
}

export function legacyBaseline(before: string, saved: LegacyNutritionTargets | null, lifted: string[]): TargetBaseline {
  const targets = saved ?? previousDefaults;
  return {
    defaults: { rest: targets.rest, weights: targets.workout, cardio: defaultTargets.cardio },
    legacy: { before, targets, lifted: lifted.filter((date) => date < before).sort() },
  };
}

function isTargetValues(value: unknown): value is Nutrients {
  return Array.isArray(value) && value.length === 4
    && [...value].every((amount) => Number.isFinite(amount) && amount > 0);
}

export function isNutritionTargets(value: unknown): value is NutritionTargets {
  return typeof value === 'object' && value !== null
    && nutritionModes.every((mode) => isTargetValues((value as Record<string, unknown>)[mode]));
}

export function validateTargets(targets: NutritionTargets) {
  if (!isNutritionTargets(targets)) throw new RangeError('Enter a positive amount for each target.');
}

export function parseLocalPresets(input: string | undefined): NutritionTargets | null {
  const rows = input?.split('|').map((row) => row.split(','));
  if (rows?.length !== 3 || rows.some((row) => row.length !== 4)) return null;
  const [rest, weights, cardio] = rows.map(readNutrients);
  const targets = { rest, weights, cardio };
  return isNutritionTargets(targets) ? targets : null;
}

export function targetStatus(amount: number, target: number) {
  const difference = target - amount;
  // Keep sub-display differences consistent with the rounded numbers shown on the screen.
  if (Math.abs(difference) < 0.05) return 'Goal met';
  return `${formatNutrient(Math.abs(difference))} ${difference > 0 ? 'left' : 'over'}`;
}
