import { openPlannerDatabase } from './local-planner-database';
import { createNoteStorage } from './note-storage';

export const localNotes = createNoteStorage(openPlannerDatabase);
