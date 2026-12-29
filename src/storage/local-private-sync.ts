import { createSyncBackupStore } from './backup';
import { localAppointments } from './local-appointments';
import { localMoney } from './local-money';
import { localNotes } from './local-notes';
import { localNutrition } from './local-nutrition';
import { localReflection } from './local-reflection';
import { localTasks } from './local-tasks';
import { localCheckIns } from './localCheckIns';
import { createPrivateSync } from './private-sync';

export const localPrivateSync = createPrivateSync(createSyncBackupStore(
  localCheckIns, localTasks, localAppointments, localNotes, localNutrition, localMoney, localReflection,
));
