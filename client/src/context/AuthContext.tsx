import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser, LoginResult, SupportContact } from '../api/auth';
import * as authApi from '../api/auth';
import { SESSION_EXPIRED_EVENT, SUPPORT_SESSION_ENDED_EVENT, eraseLegacySessionKeys, inSupportMode } from '../api/client';
import { setServiceRestarting, setSupportContact } from '../api/connection';
import { hydratePreferences, migrateLegacyPreferences, resetPreferences } from '../preferences/store';
import { forgetLastEmail, rememberLastEmail } from './sessionReturn';
import { clearImageCache } from '../components/imageStore';
import { clearDataCache } from '../api/cache';
import { withActiveBranch } from './activeBranch';

/** 026 (R5): `restoring` while the bootstrap refresh is in flight — protected routes show a skeleton, never a
 * redirect to /login, so a reload or a new tab never flashes the sign-in page before the cookie is checked. */
export type AuthStatus = 'restoring' | 'signed-in' | 'signed-out';

interface AuthContextType {
  user: AuthUser | null;
  support: SupportContact | null;
  status: AuthStatus;
  /** Stores the session (026: the access token lives in `api/client.ts`'s memory, never here). */
  login: (result: LoginResult) => void;
  /** Revokes the refresh-token cookie on the server (best effort) and clears the session. */
  logout: (everywhere?: boolean) => Promise<void>;
  isAuthenticated: boolean;
  /** True right after a silent refresh failed, so the login page can explain the redirect. */
  sessionExpired: boolean;
  /** 021 US18: merges a change of the signed-in user (e.g. their new photo) into the session. */
  updateUser: (patch: Partial<AuthUser>) => void;
  /**
   * T139: re-read the session after a change that alters what the session says about the clinic. A module switch changes `features`, `modules` and
   * `read_only_modules`, and a screen that keeps only its own copy leaves the menu and the guards on the state from before the switch: the page still
   * renders and every request on it answers 403. The refresh token is rotated under the same lock as every other refresh.
   */
  reloadSession: () => Promise<void>;
  /** 028 (P48): the support session this tab ran has ended (by anyone) - the "session ended" screen shows instead of the sign-in page. */
  supportEnded: boolean;
  /** Live walk 2026-10-20: the user signed out themselves — the next sign-in (maybe someone else) starts fresh. */
  signedOutByUser: boolean;
}

/** Issue #955: how long the restore waits before the page says that the service is not answering. */
export const RESTORE_NOTICE_MS = 4_000;

/** 028 (P47): the support-session page opens in its own tab with a one-time code - it never tries the cookie. 044 (audit TEN-01):
 * nor does the waiting-hall screen, which reads the calls with its display link only (a TV in the hall holds no session). */
const isSupportEntry = (): boolean =>
  typeof window !== 'undefined' && (window.location.pathname.startsWith('/support-session') || window.location.pathname.startsWith('/waiting-display'));

/** Exported (only) so components that must degrade gracefully outside an `AuthProvider` (e.g. in a unit test
 * that renders a component in isolation) can read it with `useContext` directly instead of `useAuth()`,
 * which throws. Pages should still use `useAuth()`. */
export const AuthContext = createContext<AuthContextType | null>(null);

export interface AuthProviderProps {
  children: React.ReactNode;
  /**
   * Test-only seam: when given, the provider starts in that state synchronously instead of calling
   * `authApi.refresh()` — a real bootstrap always takes at least one microtask tick (an `await` never resolves
   * perfectly synchronously, even for an already-settled value), which would otherwise force every test asserting
   * on signed-in content to add a flush after rendering. Never passed by the real application (`App.tsx`), so
   * production always goes through the real cookie-restore bootstrap.
   */
  bootstrap?: LoginResult | null;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children, bootstrap }) => {
  const supportEntry = bootstrap === undefined && isSupportEntry();
  const bootstrapped = bootstrap !== undefined || supportEntry;
  const [user, setUser] = useState<AuthUser | null>(() => (bootstrapped && bootstrap ? bootstrap.user : null));
  const [support, setSupport] = useState<SupportContact | null>(() => (bootstrapped && bootstrap ? bootstrap.support : null));
  const [status, setStatus] = useState<AuthStatus>(() => (!bootstrapped ? 'restoring' : bootstrap ? 'signed-in' : 'signed-out'));
  const [sessionExpired, setSessionExpired] = useState(false);
  const [supportEnded, setSupportEnded] = useState(false);
  const [signedOutByUser, setSignedOutByUser] = useState(false);
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // 026 (D19, FR-056): the API interceptor and the crash screen read the support contact from outside React
  // (like the access token) — kept in step with every change of `support` here, including the initial bootstrap.
  useEffect(() => {
    setSupportContact(support);
  }, [support]);

  // The bootstrap seam hydrates preferences synchronously, during the very first render (a lazy initializer, not
  // an effect) — exactly like the old localStorage-backed session did — so a child reading `usePreference(...)`
  // on its first render already sees the account's values, with no extra render pass for tests to await.
  useState(() => {
    if (bootstrapped && bootstrap) {
      hydratePreferences(bootstrap.user.preferences ?? {});
      migrateLegacyPreferences();
    }
    return null;
  });

  useEffect(() => {
    if (bootstrapped) return;
    // 026 (R5, D2): old versions kept the session in page storage — erase it once, then try the cookie.
    eraseLegacySessionKeys();
    let cancelled = false;
    // #955: a proxy in front of a stopped API accepts the request and never answers. The request is not abandoned: the API may have replaced
    // the refresh token already, and dropping its answer would lose the new one. An answer that comes late clears the notice by itself.
    const notice = setTimeout(setServiceRestarting, RESTORE_NOTICE_MS);
    (async () => {
      try {
        const result = await authApi.refresh().finally(() => clearTimeout(notice));
        if (cancelled) return;
        setUser(withActiveBranch(result.user));
        setSupport(result.support);
        setStatus('signed-in');
        hydratePreferences(result.user.preferences ?? {});
        migrateLegacyPreferences();
      } catch {
        if (cancelled) return;
        setStatus('signed-out');
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(notice);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback((result: LoginResult) => {
    setUser(withActiveBranch(result.user));
    setSupport(result.support);
    setStatus('signed-in');
    setSessionExpired(false);
    setSupportEnded(false);
    setSignedOutByUser(false);
    forgetLastEmail();
    hydratePreferences(result.user.preferences ?? {});
    migrateLegacyPreferences();
  }, []);

  const reloadSession = useCallback(async () => {
    try {
      const result = await authApi.refresh();
      setUser(withActiveBranch(result.user));
      setSupport(result.support);
    } catch {
      // An expired session is the interceptor's business, and it already broadcasts what it did.
    }
  }, []);

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    setUser((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const logout = useCallback(async (everywhere = false) => {
    const support = inSupportMode();
    try {
      // 028: a support tab ends its session; it holds no cookie of its own to revoke.
      if (support) await authApi.endSupportSession();
      else await authApi.logout(everywhere);
    } catch {
      /* the session ends locally regardless (spec: logout is idempotent) */
    }
    resetPreferences();
    forgetLastEmail();
    // 021 US18: the photos fetched for this session go with it; 069: so do the kept answers.
    clearImageCache();
    clearDataCache();
    setSignedOutByUser(true);
    setUser(null);
    setSupport(null);
    setStatus('signed-out');
    if (support) setSupportEnded(true);
  }, []);

  // A refresh failed somewhere (the interceptor, the proactive timer, or another tab's broadcast) — mirror it.
  useEffect(() => {
    const onExpired = () => {
      // 014 R6 (S005-2): the sign-in form offers this user's email again.
      // 064: what the sign-in field is filled with next time — the name when the clinic holds no address.
      rememberLastEmail(userRef.current?.email ?? userRef.current?.username ?? undefined);
      resetPreferences();
      clearDataCache();
      setUser(null);
      setSupport(null);
      setStatus('signed-out');
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // 028 (P48): the API said the support session ended (operator, Owner, expiry, setting, ...) - show the ended screen.
  useEffect(() => {
    const onEnded = () => {
      resetPreferences();
      clearImageCache();
      clearDataCache();
      setUser(null);
      setSupport(null);
      setStatus('signed-out');
      setSupportEnded(true);
    };
    window.addEventListener(SUPPORT_SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(SUPPORT_SESSION_ENDED_EVENT, onEnded);
  }, []);

  const value = useMemo(
    () => ({ user, support, status, login, logout, isAuthenticated: status === 'signed-in', sessionExpired, updateUser, reloadSession, supportEnded, signedOutByUser }),
    [user, support, status, login, logout, sessionExpired, updateUser, reloadSession, supportEnded, signedOutByUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
