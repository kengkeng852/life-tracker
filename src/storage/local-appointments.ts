import { createAppointmentStorage } from './appointment-storage';
import { openPlannerDatabase } from './local-planner-database';

export const localAppointments = createAppointmentStorage(openPlannerDatabase);
