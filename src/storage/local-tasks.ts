import { openPlannerDatabase } from './local-planner-database';
import { createTaskStorage } from './task-storage';

export const localTasks = createTaskStorage(openPlannerDatabase);
