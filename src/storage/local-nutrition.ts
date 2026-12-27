import { openPlannerDatabase } from './local-planner-database';
import { createNutritionStorage } from './nutrition-storage';

export const localNutrition = createNutritionStorage(openPlannerDatabase);
