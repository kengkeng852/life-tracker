import { openPlannerDatabase } from './local-planner-database';
import { createReflectionStorage } from './reflection-storage';

export const localReflection = createReflectionStorage(openPlannerDatabase);
