import { useEffect, type RefObject } from 'react';
import { useBlocker } from 'react-router-dom';

/**
 * Guards unsaved work (013 research R1 — B009-1 visit notes, B003-1 role permissions).
 *
 * While `when` is true: a browser reload/close asks first (`beforeunload`), and an in-app navigation to a
 * different path is blocked until the caller resolves the returned blocker (Stay → `reset`, Leave →
 * `proceed`). Signing out (`/login`) is never blocked. `bypassRef.current = true` lets the page itself leave
 * after it has saved (e.g. *Book follow-up* navigating right after flushing the notes).
 */
export const useUnsavedChangesGuard = (when: boolean, bypassRef?: RefObject<boolean>) => {
  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (bypassRef?.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when, bypassRef]);

  return useBlocker(
    ({ currentLocation, nextLocation }) =>
      when && !bypassRef?.current && nextLocation.pathname !== currentLocation.pathname && nextLocation.pathname !== '/login',
  );
};
