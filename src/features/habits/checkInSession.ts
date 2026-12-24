import type { CheckInChange, CheckInStorage, HabitData } from '../../storage/checkInStorage';
import { type CheckIns, countHabitCheckIns, type Habit, habitScheduleMask, localDateKey, setCheckIn, toggleCheckIn } from './checkIns.ts';
import {
  archiveBeforeDeleteError, checkInsChangedError, type HabitChange, type HabitDraft, type HabitLifecycleChange,
  habitNameKey, habitScheduleStart, liftingManagementError, validateHabitDraft,
} from './habitChanges.ts';
import { liftingId } from './lifting.ts';

type PendingSave =
  | { kind: 'checkIn'; change: CheckInChange; next: CheckIns }
  | { kind: 'habit'; change: HabitChange }
  | { kind: 'lifecycle'; change: HabitLifecycleChange };
type HabitSaveResult = { saved: boolean; error?: string };
type Snapshot =
  | { phase: 'idle' | 'loading' | 'loadError'; checkIns?: undefined; habits?: undefined }
  | ({ phase: 'ready' } & HabitData)
  | ({ phase: 'saving' | 'saveError'; pending: PendingSave } & HabitData);

export function createCheckInSession(storage: CheckInStorage) {
  const initial: Snapshot = { phase: 'idle' };
  let snapshot: Snapshot = initial;
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }

  async function load() {
    if (snapshot.phase !== 'idle' && snapshot.phase !== 'loadError') return;
    publish({ phase: 'loading' });
    let data: HabitData;
    try {
      data = await storage.load();
    } catch {
      publish({ phase: 'loadError' });
      return;
    }
    publish({ phase: 'ready', ...data });
  }

  async function save({ checkIns, habits }: HabitData, pending: PendingSave): Promise<HabitSaveResult> {
    // Publish synchronously so rapid taps see the write lock before React re-renders.
    publish({ phase: 'saving', checkIns, habits, pending });
    try {
      if (pending.kind === 'habit') {
        habits = await storage.saveHabit(pending.change);
      } else if (pending.kind === 'lifecycle') {
        const { data, error } = await storage.changeHabitLifecycle(pending.change);
        publish({ phase: 'ready', ...data });
        return error ? { saved: false, error } : { saved: true };
      } else {
        const rejection = await storage.save(pending.change);
        if (rejection) {
          publish({ phase: 'ready', ...rejection.conflict });
          return { saved: false };
        }
        checkIns = pending.next;
      }
    } catch {
      publish({ phase: 'saveError', checkIns, habits, pending });
      return { saved: false };
    }
    publish({ phase: 'ready', checkIns, habits });
    return { saved: true };
  }

  return {
    load,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async toggle(date: Date, habit: Pick<Habit, 'id'>, today: Date) {
      if (snapshot.phase !== 'ready') return;
      const current = snapshot.habits.find(({ id }) => id === habit.id);
      if (!current) return;
      const { checkIns } = snapshot;
      const next = toggleCheckIn(checkIns, date, current, today);
      if (next === checkIns) return;

      const dateKey = localDateKey(date);
      const change = { dateKey, habitId: habit.id, done: next.get(dateKey)?.has(habit.id) ?? false };
      await save(snapshot, { kind: 'checkIn', change, next });
    },
    async setLifting(date: Date, done: boolean, today: Date) {
      if (snapshot.phase !== 'ready') return;
      const dateKey = localDateKey(date);
      if (dateKey > localDateKey(today)) return;

      const { checkIns } = snapshot;
      const next = setCheckIn(checkIns, dateKey, liftingId, done);
      if (next === checkIns) return;

      await save(snapshot, { kind: 'checkIn', change: { dateKey, habitId: liftingId, done }, next });
    },
    async saveHabit(draft: HabitDraft, habitId: string | null, today: Date): Promise<HabitSaveResult> {
      if (snapshot.phase !== 'ready') return { saved: false };
      const error = validateHabitDraft(draft);
      if (error) return { saved: false, error };
      if (habitId !== null && !snapshot.habits.some(({ id, archived }) => id === habitId && !archived)) {
        return { saved: false, error: 'This habit is no longer available.' };
      }
      const nameKey = habitNameKey(draft.label);
      if (snapshot.habits.some(({ id, label }) => id !== habitId && habitNameKey(label) === nameKey)) {
        return { saved: false, error: 'A habit already uses this name.' };
      }

      const creating = habitId === null;
      const id = habitId ?? `habit-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const change = { ...draft, id, creating, from: habitScheduleStart(today, creating) };
      return save(snapshot, { kind: 'habit', change });
    },
    async changeHabitLifecycle(change: HabitLifecycleChange): Promise<HabitSaveResult> {
      if (snapshot.phase !== 'ready') return { saved: false };
      if (change.id === liftingId) return { saved: false, error: liftingManagementError };
      const habit = snapshot.habits.find(({ id }) => id === change.id);
      if (!habit) return { saved: false, error: 'This habit is no longer available.' };
      if (change.action === 'delete') {
        if (!habit.archived) return { saved: false, error: archiveBeforeDeleteError };
        if (countHabitCheckIns(snapshot.checkIns, habit.id) !== change.confirmedCheckIns) {
          return { saved: false, error: checkInsChangedError };
        }
      }
      return save(snapshot, { kind: 'lifecycle', change });
    },
    async retryHabitLifecycle(): Promise<HabitSaveResult> {
      if (snapshot.phase !== 'saveError' || snapshot.pending.kind !== 'lifecycle') return { saved: false };
      return save(snapshot, snapshot.pending);
    },
    async retrySave() {
      if (snapshot.phase !== 'saveError' || snapshot.pending.kind !== 'checkIn') return false;
      return (await save(snapshot, snapshot.pending)).saved;
    },
    async retryHabitSave(today: Date): Promise<HabitSaveResult> {
      if (snapshot.phase !== 'saveError' || snapshot.pending.kind !== 'habit') return { saved: false };
      const previous = snapshot;
      const { pending } = snapshot;
      const { id, creating, from, label, weekdayMask } = pending.change;
      if (from === habitScheduleStart(today, creating)) {
        return save(previous, pending);
      }

      // A write may have committed before its acknowledgement was lost. Reconcile without
      // writing the old start date, which may now belong to the user's history.
      publish({ ...previous, phase: 'saving' });
      let data: HabitData;
      try {
        data = await storage.load();
      } catch {
        publish(previous);
        return { saved: false };
      }
      publish({ phase: 'ready', ...data });
      const habit = data.habits.find((item) => item.id === id);
      if (habit && habit.label === label.trim() && habitScheduleMask(habit, from) === weekdayMask) {
        return { saved: true };
      }
      return { saved: false, error: 'The start date changed. Check the date and save again.' };
    },
  };
}
