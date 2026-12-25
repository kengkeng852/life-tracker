import { exportBackup } from './backup';
import { localAppointments } from './local-appointments';
import { localTasks } from './local-tasks';
import { localCheckIns } from './localCheckIns';

export function exportLocalBackup(): Promise<string> {
  return exportBackup(localCheckIns, localTasks, localAppointments);
}
