import { shiftLocalDay } from '../../dates/local-date.ts';
import { type Habit, habitScheduleMask, localDateKey } from './checkIns.ts';

export const habitReminderPrefix = 'kengy-habits-reminder:';
export const habitReminderDays = 35;

type ReminderSettings = { time: string | null; skippedDate: string | null; queuedIds: readonly string[] };
type Snapshot = Pick<ReminderSettings, 'time' | 'skippedDate'> & {
  phase: 'loading' | 'saving' | 'ready' | 'blocked' | 'error' | 'unsupported';
};
type ReminderDevice = {
  supported: boolean;
  now: () => Date;
  readSettings: () => Promise<ReminderSettings | null>;
  saveSettings: (settings: ReminderSettings) => Promise<void>;
  readHabits: () => Promise<readonly Habit[]>;
  permission: (ask: boolean) => Promise<boolean>;
  list: () => Promise<string[]>;
  cancel: (id: string) => Promise<void>;
  schedule: (id: string, date: Date) => Promise<void>;
};

const defaultSettings: ReminderSettings = { time: null, skippedDate: null, queuedIds: [] };

export function isHabitReminderTime(time: string) {
  return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time);
}

function scheduledReminderDates(habits: readonly Habit[], time: string, now: Date, skippedDate?: string | null) {
  if (!isHabitReminderTime(time)) return [];
  const [hour, minute] = time.split(':').map(Number);
  const dates = new Map<string, Date>();
  for (let index = 0; index < habitReminderDays; index += 1) {
    const date = shiftLocalDay(now, index);
    const key = localDateKey(date);
    if (key === skippedDate || !habits.some((habit) => !habit.archived && (habitScheduleMask(habit, key) & (1 << date.getDay())))) continue;
    date.setHours(hour, minute, 0, 0);
    // A skipped local clock time during a daylight-saving jump has no matching trigger.
    if (date.getHours() === hour && date.getMinutes() === minute && localDateKey(date) === key) {
      dates.set(key, date);
    }
  }
  return [...dates.values()];
}

export function habitReminderDates(habits: readonly Habit[], time: string, now: Date, skippedDate?: string | null) {
  return scheduledReminderDates(habits, time, now, skippedDate).filter((date) => date > now);
}

export function createHabitReminderService(device: ReminderDevice) {
  const initial: Snapshot = { phase: device.supported ? 'loading' : 'unsupported', time: null, skippedDate: null };
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let queue = Promise.resolve();

  function publish(phase: Snapshot['phase'], settings: Pick<ReminderSettings, 'time' | 'skippedDate'>) {
    snapshot = { phase, time: settings.time, skippedDate: settings.skippedDate };
    listeners.forEach((listener) => listener());
  }

  async function reconcile(settings: ReminderSettings, hasPermission: boolean) {
    const habits = settings.time && hasPermission ? await device.readHabits() : [];
    const pending = new Set((await device.list()).filter((id) => id.startsWith(habitReminderPrefix)));
    const now = device.now();
    const today = localDateKey(now);
    // Only an elapsed reminder missing from the native queue may already have fired.
    const mayHaveFired = settings.queuedIds.some((id) => {
      const date = new Date(Number(id.slice(habitReminderPrefix.length)));
      return !pending.has(id) && date <= now && localDateKey(date) === today;
    });
    const skippedDate = mayHaveFired || settings.skippedDate === today ? today : null;
    const dates = settings.time && hasPermission ? scheduledReminderDates(habits, settings.time, now, skippedDate) : [];
    const wanted = new Map<string, Date>();
    for (const date of dates) {
      const id = `${habitReminderPrefix}${date.getTime()}`;
      // Inexact native alarms may still be pending after the requested time.
      if (date > now || pending.has(id)) wanted.set(id, date);
    }

    try {
      for (const id of pending) {
        if (!wanted.has(id)) {
          await device.cancel(id);
          pending.delete(id);
        }
      }
      for (const [id, date] of wanted) {
        if (!pending.has(id) && date > device.now()) {
          await device.schedule(id, date);
          pending.add(id);
        }
      }
    } finally {
      const queuedIds = [...pending].sort();
      // Save successful operations even when reconciliation has to be retried.
      if (skippedDate !== settings.skippedDate || queuedIds.join() !== settings.queuedIds.join()) {
        await device.saveSettings({ ...settings, skippedDate, queuedIds });
      }
    }
    return { ...settings, skippedDate };
  }

  function enqueue(work: () => Promise<void>) {
    if (!device.supported) return Promise.resolve();
    queue = queue.then(work).catch(() => publish('error', snapshot));
    return queue;
  }

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh() {
      return enqueue(async () => {
        const settings = await device.readSettings();
        if (!settings) {
          if (snapshot.phase !== 'blocked') publish('ready', defaultSettings);
          return;
        }
        publish('saving', settings);
        const allowed = settings.time !== null && await device.permission(false);
        const reconciled = await reconcile(settings, allowed);
        publish(settings.time && !allowed ? 'blocked' : 'ready', reconciled);
      });
    },
    setTime(time: string | null) {
      if (time !== null && !isHabitReminderTime(time)) return Promise.resolve();
      return enqueue(async () => {
        const current = await device.readSettings() ?? defaultSettings;
        publish('saving', current);
        const allowed = time !== null && await device.permission(true);
        if (time !== null && !allowed) {
          const reconciled = await reconcile(current, false);
          publish('blocked', reconciled);
          return;
        }

        const settings = { ...current, time };
        await device.saveSettings(settings);
        publish('saving', settings);
        const reconciled = await reconcile(settings, allowed);
        publish('ready', reconciled);
      });
    },
  };
}
