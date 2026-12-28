import { parseLocalPresets } from '../features/nutrition/targets';
import { openPlannerDatabase } from './local-planner-database';
import { localCheckIns } from './localCheckIns';
import { createNutritionStorage } from './nutrition-storage';

export const configuredNutritionPresets = parseLocalPresets(process.env.EXPO_PUBLIC_NUTRITION_PRESETS);

export const localNutrition = createNutritionStorage(openPlannerDatabase, {
  localPresets: configuredNutritionPresets,
  legacyLifting: localCheckIns.liftingHistory,
});
