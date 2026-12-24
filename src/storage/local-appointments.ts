import { openDatabaseAsync } from 'expo-sqlite';

import { createAppointmentStorage } from './appointment-storage';

export const localAppointments = createAppointmentStorage(() => openDatabaseAsync('kengy-planner.db'));
