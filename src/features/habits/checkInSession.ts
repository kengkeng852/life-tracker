import type { CheckInChange, CheckInStorage } from '../../storage/checkInStorage';
import { type CheckIns, type Habit, localDateKey, setCheckIn, toggleCheckIn } from './checkIns.ts';
import { liftingId } from './lifting.ts';

type PendingSave = { change: CheckInChange; next: CheckIns };
type Snapshot =
  | { phase: 'idle' | 'loading' | 'loadError'; checkIns?: undefined }
  | { phase: 'ready' | 'saving'; checkIns: CheckIns }
  | { phase: 'saveError'; checkIns: CheckIns; pending: PendingSave };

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
    let checkIns: CheckIns;
    try {
      checkIns = await storage.load();
    } catch {
      publish({ phase: 'loadError' });
      return;
    }
    publish({ phase: 'ready', checkIns });
  }

  async function save(checkIns: CheckIns, pending: PendingSave) {
    // Publish synchronously so rapid taps see the write lock before React re-renders.
    publish({ phase: 'saving', checkIns });
    try {
      await storage.save(pending.change);
    } catch {
      publish({ phase: 'saveError', checkIns, pending });
      return;
    }
    publish({ phase: 'ready', checkIns: pending.next });
  }

  return {
    load,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initial,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async toggle(date: Date, habit: Habit, today: Date) {
      if (snapshot.phase !== 'ready') return;
      const { checkIns } = snapshot;
      const next = toggleCheckIn(checkIns, date, habit, today);
      if (next === checkIns) return;

      const dateKey = localDateKey(date);
      const change = { dateKey, habitId: habit.id, done: next.get(dateKey)?.has(habit.id) ?? false };
      await save(checkIns, { change, next });
    },
    async setLifting(date: Date, done: boolean, today: Date) {
      if (snapshot.phase !== 'ready') return;
      const dateKey = localDateKey(date);
      if (dateKey > localDateKey(today)) return;

      const { checkIns } = snapshot;
      const next = setCheckIn(checkIns, dateKey, liftingId, done);
      if (next === checkIns) return;

      await save(checkIns, { change: { dateKey, habitId: liftingId, done }, next });
    },
    async retrySave() {
      if (snapshot.phase !== 'saveError') return;
      await save(snapshot.checkIns, snapshot.pending);
    },
  };
}
