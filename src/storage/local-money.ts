import { createMoneyStorage } from './money-storage';
import { openPlannerDatabase } from './local-planner-database';

export const localMoney = createMoneyStorage(openPlannerDatabase);
