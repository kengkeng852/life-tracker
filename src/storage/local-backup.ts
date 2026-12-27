import { exportBackup, restoreBackup } from './backup';
import { localAppointments } from './local-appointments';
import { localNotes } from './local-notes';
import { localNutrition } from './local-nutrition';
import { localTasks } from './local-tasks';
import { localCheckIns } from './localCheckIns';

export function exportLocalBackup(): Promise<string> {
  return exportBackup(localCheckIns, localTasks, localAppointments, localNotes, localNutrition);
}

export function restoreLocalBackup(json: string): Promise<void> {
  return restoreBackup(json, localCheckIns, localTasks, localAppointments, localNotes, localNutrition);
}
