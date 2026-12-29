import { createContext, useContext, useLayoutEffect } from 'react';

import type { SyncSection } from '../../storage/private-sync';

type RestoreState = {
  revision: number;
  synced: Partial<Record<SyncSection, number>>;
  onRestored: () => void;
  onSynced: (sections: readonly SyncSection[]) => void;
  beforeSyncApply: (sections: readonly SyncSection[]) => void;
  setSyncBlocking: (blocking: boolean) => void;
  registerEdit: (section: SyncSection) => () => void;
};

export const RestoreContext = createContext<RestoreState>({
  revision: 0, synced: {}, onRestored: () => {}, onSynced: () => {},
  beforeSyncApply: () => {}, setSyncBlocking: () => {}, registerEdit: () => () => {},
});

export function useStorageRevision(...sections: SyncSection[]) {
  const { revision, synced } = useContext(RestoreContext);
  return [revision, ...sections.map((section) => synced[section] ?? 0)].join('/');
}

export function useSyncEdit(section: SyncSection, active: boolean) {
  const { registerEdit } = useContext(RestoreContext);
  useLayoutEffect(() => {
    if (active) return registerEdit(section);
  }, [active, registerEdit, section]);
}
