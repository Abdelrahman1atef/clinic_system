import { useEffect, useState } from 'react';
import * as onboardingApi from '../../api/onboarding';
import { SETUP_REQUIRED_EVENT } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { SETUP_CHANGED_EVENT } from './setupSignal';

/**
 * 049 (MVP v1.47 §5 SR7): the *Finish setup* list for who may read it (Organization Read — Owner, Admin), read once and again after
 * a setup save or a `setup_required` refusal. `null` while it loads, when it cannot be read, or for anyone else — the views then
 * show nothing (they are helpers; the API refuses what needs a missing setting anyway).
 */
export const useSetupState = () => {
  const { can } = usePermissions();
  const allowed = can('organization', 'read');
  const [state, setState] = useState<onboardingApi.Onboarding | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(SETUP_CHANGED_EVENT, bump);
    window.addEventListener(SETUP_REQUIRED_EVENT, bump);
    return () => {
      window.removeEventListener(SETUP_CHANGED_EVENT, bump);
      window.removeEventListener(SETUP_REQUIRED_EVENT, bump);
    };
  }, []);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    onboardingApi
      .onboarding()
      .then((data) => {
        if (!cancelled) setState(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [allowed, version]);

  return { state: allowed ? state : null, setState };
};

/** Ready once every required step is done — an answer from before 049 (no `ready`) counts as ready (no banner). */
export const isSetupReady = (state: onboardingApi.Onboarding): boolean => state.ready !== false;
