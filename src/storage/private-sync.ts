export const syncSections = ['habits', 'planner', 'notes', 'nutrition', 'money', 'reflections'] as const;
export type SyncSection = typeof syncSections[number];

type Binding = { endpoint: string; owner: string };
type Version = { revision: number; payload: string };
type Operation = { id: string; baseRevision: number; payload: string };
type SectionState = { base?: Version; pending?: Operation; conflict?: Version };

export type SyncState = Binding & {
  enabled: boolean;
  sections: Partial<Record<SyncSection, SectionState>>;
};

export type LocalSnapshot = Record<SyncSection, { payload: string; pristine: boolean }>;
export type SyncConflict = { section: SyncSection; device: string; cloud: Version };

export type SyncTransaction = {
  state: SyncState | null;
  save: (state: SyncState) => Promise<void>;
  read: () => Promise<LocalSnapshot>;
  replace: (versions: Partial<Record<SyncSection, string>>) => Promise<void>;
  newId: () => Promise<string>;
};

export type SyncStore = {
  transaction: <Result>(work: (db: SyncTransaction) => Promise<Result>) => Promise<Result>;
};

export type SyncRemote = Binding & {
  pull: (known: Partial<Record<SyncSection, number>>) => Promise<(Version & { section: SyncSection })[]>;
  push: (section: SyncSection, operation: Operation) => Promise<number>;
};

export class SyncBindingError extends Error {}
export class SyncConflictChangedError extends Error {}
export class SyncDraftOpenError extends Error {}

type ApplyCallback = (sections: readonly SyncSection[]) => void;

function checkBinding(state: SyncState | null, binding: Binding): asserts state is SyncState {
  if (!state?.enabled || state.endpoint !== binding.endpoint || state.owner !== binding.owner) {
    throw new SyncBindingError('Private sync requires an enabled connection to the original owner and project.');
  }
}

export function createPrivateSync(store: SyncStore) {
  async function setEnabled(binding: Binding, enabled: boolean) {
    await store.transaction(async ({ state, save }) => {
      if (state && (state.endpoint !== binding.endpoint || state.owner !== binding.owner)) {
        throw new SyncBindingError('This installation is already bound to another cloud owner or project.');
      }
      await save({ ...(state ?? { endpoint: binding.endpoint, owner: binding.owner, sections: {} }), enabled });
    });
  }

  function status() {
    return store.transaction(async ({ state, read }) => {
      const conflicts: SyncConflict[] = [];
      if (state && syncSections.some((section) => state.sections[section]?.conflict)) {
        const local = await read();
        for (const section of syncSections) {
          const cloud = state.sections[section]?.conflict;
          if (cloud) conflicts.push({ section, device: local[section].payload, cloud });
        }
      }
      return { enabled: state?.enabled ?? false, conflicts };
    });
  }

  async function pushPending(remote: SyncRemote) {
    const queued = await store.transaction(async ({ state }) => {
      checkBinding(state, remote);
      return state.sections;
    });
    let stale = false;
    for (const section of syncSections) {
      const pending = queued[section]?.pending;
      if (!pending) continue;

      const revision = await remote.push(section, pending);
      if (!Number.isSafeInteger(revision) || (revision !== 0 && revision !== pending.baseRevision + 1)) {
        throw new Error('Invalid sync acknowledgement.');
      }
      if (revision === 0) stale = true;
      await store.transaction(async ({ state, save }) => {
        checkBinding(state, remote);
        const version = state.sections[section];
        if (version?.pending?.id !== pending.id) return;
        if (revision > 0) version.base = { revision, payload: pending.payload };
        delete version.pending;
        await save(state);
      });
    }
    return stale;
  }

  async function pull(remote: SyncRemote, onApplied: ApplyCallback, beforeApply?: ApplyCallback) {
    const known = await store.transaction(async ({ state }) => {
      checkBinding(state, remote);
      return Object.fromEntries(syncSections.map((section) => [section, state.sections[section]?.base?.revision ?? 0]));
    });
    const updates = await remote.pull(known);
    if (!updates.length) return;

    const applied = await store.transaction(async ({ state, save, read, replace }) => {
      checkBinding(state, remote);
      const local = await read();
      const replacements: Partial<Record<SyncSection, string>> = {};
      for (const { section, revision, payload } of updates) {
        const version = state.sections[section] ??= {};
        if (revision <= (version.base?.revision ?? 0) || version.pending) continue;
        const device = local[section];
        if (device.payload === payload) {
          version.base = { revision, payload };
          delete version.conflict;
        } else if (!version.conflict && (version.base ? version.base.payload === device.payload : device.pristine)) {
          version.base = { revision, payload };
          replacements[section] = payload;
        } else {
          version.conflict = { revision, payload };
        }
      }
      const applied = syncSections.filter((section) => replacements[section] !== undefined);
      if (applied.length) {
        beforeApply?.(applied);
        await replace(replacements);
        const installed = await read();
        for (const section of applied) {
          state.sections[section]!.base!.payload = installed[section].payload;
        }
      }
      await save(state);
      return applied;
    });
    if (applied.length) onApplied(applied);
  }

  let running = false;
  async function sync(remote: SyncRemote, onApplied: ApplyCallback, beforeApply?: ApplyCallback) {
    if (running) throw new Error('Cloud sync is already running.');
    running = true;
    try {
      // Replay uncertain uploads before reading revisions from other devices.
      await pushPending(remote);
      await pull(remote, onApplied, beforeApply);
      await store.transaction(async ({ state, save, read, newId }) => {
        checkBinding(state, remote);
        const local = await read();
        for (const section of syncSections) {
          const version = state.sections[section] ??= {};
          const { payload } = local[section];
          if (!version.conflict && !version.pending && payload !== version.base?.payload) {
            version.pending = { id: await newId(), baseRevision: version.base?.revision ?? 0, payload };
          }
        }
        await save(state);
      });
      // A rejected upload raced a second device after the first pull.
      if (await pushPending(remote)) await pull(remote, onApplied, beforeApply);
    } finally {
      running = false;
    }
  }

  async function resolve(binding: Binding, compared: SyncConflict, keep: 'device' | 'cloud',
    onApplied: ApplyCallback, beforeApply?: ApplyCallback) {
    await store.transaction(async ({ state, save, read, replace, newId }) => {
      checkBinding(state, binding);
      const local = await read();
      const { section, cloud, device } = compared;
      const version = state.sections[section];
      if (version?.conflict?.revision !== cloud.revision || version.conflict.payload !== cloud.payload
        || local[section].payload !== device) {
        throw new SyncConflictChangedError('The versions changed. Review the latest versions before choosing.');
      }
      if (keep === 'device') {
        version.base = cloud;
        version.pending = { id: await newId(), baseRevision: cloud.revision, payload: device };
      } else {
        beforeApply?.([section]);
        await replace({ [section]: cloud.payload });
        version.base = { revision: cloud.revision, payload: (await read())[section].payload };
      }
      delete version.conflict;
      await save(state);
    });
    if (keep === 'cloud') onApplied([compared.section]);
  }

  return { setEnabled, status, sync, resolve };
}
