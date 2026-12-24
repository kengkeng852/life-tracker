import { openDatabaseAsync } from 'expo-sqlite';

export function openPlannerDatabase() {
  return openDatabaseAsync('kengy-planner.db');
}
