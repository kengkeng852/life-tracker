import { openDatabaseAsync } from 'expo-sqlite';
import { Platform } from 'react-native';

import { localCheckIns } from '../../storage/localCheckIns';
import { createHabitReminderService, habitReminderPrefix, isHabitReminderTime } from './habit-reminders';

const androidChannel = 'habit-reminders';
const supported = Platform.OS === 'ios' || Platform.OS === 'android';
let database: ReturnType<typeof openDatabaseAsync> | undefined;
let notifications: Promise<typeof import('expo-notifications')> | undefined;

function preferences() {
  database ??= openDatabaseAsync('kengy-device.db').then(async (connection) => {
    await connection.execAsync(`
      CREATE TABLE IF NOT EXISTS habit_reminder_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        time TEXT,
        skipped_date TEXT,
        queued_ids TEXT NOT NULL DEFAULT ''
      )
    `);
    const columns = await connection.getAllAsync<{ name: string }>('PRAGMA table_info(habit_reminder_settings)');
    if (!columns.some(({ name }) => name === 'queued_ids')) {
      await connection.execAsync("ALTER TABLE habit_reminder_settings ADD COLUMN queued_ids TEXT NOT NULL DEFAULT ''");
    }
    return connection;
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

function nativeNotifications() {
  notifications ??= import('expo-notifications').then((api) => {
    api.setNotificationHandler({
      async handleNotification(notification) {
        const reminder = notification.request.identifier.startsWith(habitReminderPrefix);
        return { shouldShowBanner: reminder, shouldShowList: reminder, shouldPlaySound: reminder, shouldSetBadge: false };
      },
    });
    return api;
  }).catch((error) => {
    notifications = undefined;
    throw error;
  });
  return notifications;
}

export const localHabitReminders = createHabitReminderService({
  supported,
  now: () => new Date(),
  async readSettings() {
    const db = await preferences();
    const row = await db.getFirstAsync<{ time: string | null; skipped_date: string | null; queued_ids: string }>(
      'SELECT time, skipped_date, queued_ids FROM habit_reminder_settings WHERE id = 1',
    );
    if (!row) return null;
    return {
      time: row.time && isHabitReminderTime(row.time) ? row.time : null,
      skippedDate: row.skipped_date,
      queuedIds: row.queued_ids ? row.queued_ids.split(',') : [],
    };
  },
  async saveSettings({ time, skippedDate, queuedIds }) {
    const db = await preferences();
    await db.runAsync(`
      INSERT INTO habit_reminder_settings (id, time, skipped_date, queued_ids) VALUES (1, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET time = excluded.time, skipped_date = excluded.skipped_date, queued_ids = excluded.queued_ids
    `, time, skippedDate, queuedIds.join());
  },
  readHabits: localCheckIns.habitsForReminders,
  async permission(ask) {
    const api = await nativeNotifications();
    if (Platform.OS === 'android') {
      const channel = await api.setNotificationChannelAsync(androidChannel, {
        name: 'Habit reminders', importance: api.AndroidImportance.DEFAULT,
      });
      if (channel?.importance === api.AndroidImportance.NONE) return false;
    }
    const current = await api.getPermissionsAsync();
    if (current.granted || current.ios?.status === api.IosAuthorizationStatus.PROVISIONAL) return true;
    if (!ask || !current.canAskAgain) return false;
    const requested = await api.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    });
    return requested.granted;
  },
  async list() {
    const api = await nativeNotifications();
    return (await api.getAllScheduledNotificationsAsync()).map(({ identifier }) => identifier);
  },
  async cancel(id) {
    const api = await nativeNotifications();
    await api.cancelScheduledNotificationAsync(id);
  },
  async schedule(identifier, date) {
    const api = await nativeNotifications();
    await api.scheduleNotificationAsync({
      identifier,
      content: { title: 'Kengy', body: 'You have scheduled habits today.', sound: 'default' },
      trigger: Platform.OS === 'ios'
        ? { type: api.SchedulableTriggerInputTypes.CALENDAR, year: date.getFullYear(), month: date.getMonth() + 1,
          day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: 0, repeats: false }
        : { type: api.SchedulableTriggerInputTypes.DATE, date, channelId: androidChannel },
    });
  },
});
