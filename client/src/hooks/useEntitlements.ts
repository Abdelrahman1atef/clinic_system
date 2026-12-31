import { useCallback } from 'react';
import { useAuth } from '../context/AuthContext';

/**
 * 028 (MVP v1.23 §6 rule 23, §25 P33): what the clinic's plan includes, from the session payload. Cosmetic — the API
 * refuses what is not entitled. A session without the lists (older, or a test that sets none) reads as everything on.
 */
export const useEntitlements = () => {
  const { user } = useAuth();
  const modules = user?.modules;
  const readOnly = user?.read_only_modules;
  const features = user?.features;
  const withheldModules = user?.withheld_modules;

  /** The module is part of the plan (record modules that are read-only are not). */
  const hasModule = useCallback((key: string) => !modules || modules.includes(key), [modules]);
  /** A record module the plan does not include: existing records stay readable, changes are off. */
  const isReadOnly = useCallback((key: string) => !!readOnly?.includes(key), [readOnly]);
  const hasFeature = useCallback((key: string) => !features || features.includes(key), [features]);

  /**
   * T139: whether a page whose module the clinic switched off can still be opened. A **records** module that is not entitled is read-only, not gone:
   * its existing records stay readable and only its writes are refused (P33) - which is why the resolver puts it in `read_only_modules` and not out of
   * `features`. The guard and the menu read this, so a switched-off inventory stays visible and refuses its writes, while a tool module that is off
   * disappears and its address answers with a sentence. The server's 403 remains the enforcement either way.
   */
  const canOpen = useCallback((key: string) => hasFeature(key) || isReadOnly(key), [hasFeature, isReadOnly]);

  /**
   * 079 WP-24 T140-01: why a read-only module is read-only, when a purchase would not fix it. Null on an older session that carries no map - the refusal
   * then keeps its general wording rather than guessing a reason.
   */
  const withheldReason = useCallback((key: string) => withheldModules?.[key] ?? null, [withheldModules]);

  return { hasModule, isReadOnly, hasFeature, canOpen, withheldReason, plan: user?.organization?.plan ?? null, trialEndsAt: user?.organization?.trial_ends_at ?? null };
};
