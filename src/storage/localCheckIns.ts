import { openDatabaseAsync } from 'expo-sqlite';

import { createCheckInStorage } from './checkInStorage';

export const localCheckIns = createCheckInStorage(() => openDatabaseAsync('kengy.db'));
