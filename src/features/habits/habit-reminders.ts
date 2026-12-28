import { shiftLocalDay } from '../../dates/local-date.ts';
import { type Habit, habitScheduleMask, localDateKey } from './checkIns.ts';

export const habitReminderPrefix = 'kengy-habits-reminder:';
export const habitReminderDays = 35;

type ReminderSettings = { time: string | null; skippedDate: string | null };
type Snapshot = ReminderSettings & { phase: 'loading' | 'saving' | 'ready' | 'blocked' | 'error' | 'unsupported' };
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

const defaultSettings: ReminderSettings = { time: null, skippedDate: null };

export function isHabitReminderTime(time: string) {
  return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time);
}

export function habitReminderDates(habits: readonly Habit[], time: string, now: Date, skippedDate?: string | null) {
  if (!isHabitReminderTime(time)) return [];
  const [hour, minute] = time.split(':').map(Number);
  const dates = new Map<string, Date>();
  for (let index = 0; index < habitReminderDays; index += 1) {
    const date = shiftLocalDay(now, index);
    const key = localDateKey(date);
    if (key === skippedDate || !habits.some((habit) => !habit.archived && (habitScheduleMask(habit, key) & (1 << date.getDay())))) continue;
    date.setHours(hour, minute, 0, 0);
    // A skipped local clock time during a daylight-saving jump has no matching trigger.
    if (date > now && date.getHours() === hour && date.getMinutes() === minute && localDateKey(date) === key) {
      dates.set(key, date);
    }
  }
  return [...dates.values()];
}

export function createHabitReminderService(device: ReminderDevice) {
  const initial: Snapshot = { phase: device.supported ? 'loading' : 'unsupported', ...defaultSettings };
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let queue = Promise.resolve();

  function publish(phase: Snapshot['phase'], settings: ReminderSettings) {
    snapshot = { phase, time: settings.time, skippedDate: settings.skippedDate };
    listeners.forEach((listener) => listener());
  }

  async function reconcile(settings: ReminderSettings, hasPermission: boolean) {
    const dates = settings.time && hasPermission
      ? habitReminderDates(await device.readHabits(), settings.time, device.now(), settings.skippedDate)
      : [];
    const wanted = new Map(dates.map((date) => [`${habitReminderPrefix}${date.getTime()}`, date]));
    const pending = new Set((await device.list()).filter((id) => id.startsWith(habitReminderPrefix)));
    for (const id of pending) {
      if (!wanted.has(id)) await device.cancel(id);
    }
    for (const [id, date] of wanted) {
      if (!pending.has(id) && date > device.now()) await device.schedule(id, date);
    }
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
        await reconcile(settings, allowed);
        publish(settings.time && !allowed ? 'blocked' : 'ready', settings);
      });
    },
    setTime(time: string | null) {
      if (time !== null && !isHabitReminderTime(time)) return Promise.resolve();
      return enqueue(async () => {
        const current = await device.readSettings() ?? defaultSettings;
        publish('saving', current);
        const allowed = time !== null && await device.permission(true);
        if (time !== null && !allowed) {
          await reconcile(current, false);
          publish('blocked', current);
          return;
        }

        const now = device.now();
        const key = localDateKey(now);
        const wallClock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const alreadyDue = current.time !== null && current.time !== time && current.time <= wallClock;
        const settings = { time, skippedDate: alreadyDue || current.skippedDate === key ? key : null };
        await device.saveSettings(settings);
        publish('saving', settings);
        await reconcile(settings, allowed);
        publish('ready', settings);
      });
    },
  };
}
