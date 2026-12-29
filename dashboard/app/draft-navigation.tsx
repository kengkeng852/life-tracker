'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const DraftNavigation = createContext<(locked: boolean) => void>(() => {});

export function useDraftNavigation() {
  return useContext(DraftNavigation);
}

export function DraftNavigationGuard({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(false);
  const [attempted, setAttempted] = useState(false);

  function setDraftLocked(value: boolean) {
    setLocked(value);
    if (!value) setAttempted(false);
  }

  useEffect(() => {
    if (!locked) return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [locked]);

  function blockNavigation(event: { preventDefault(): void }) {
    event.preventDefault();
    setAttempted(true);
  }

  return (
    <DraftNavigation.Provider value={setDraftLocked}>
      <div
        onClickCapture={(event) => {
          if (!locked || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
          if (event.target.closest('a[data-report-navigation]')) blockNavigation(event);
        }}
        onSubmitCapture={(event) => {
          if (locked && event.target instanceof HTMLFormElement && event.target.hasAttribute('data-report-navigation')) {
            blockNavigation(event);
          }
        }}
      >
        {attempted && <p className="notice frame navigation-notice" role="alert">
          Confirm the pending entry before leaving this report. <a href="#new-entry">Go to entry</a>
        </p>}
        {children}
      </div>
    </DraftNavigation.Provider>
  );
}
