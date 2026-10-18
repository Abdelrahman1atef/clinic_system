import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyThemeChoice, startThemeSync, type ThemeChoice } from '@clinic/ui';
import * as authApi from '../api/auth';
import type { PlatformAdmin, SessionResult } from '../api/auth';
import { SESSION_EXPIRED_EVENT } from '../api/client';
import { roleCan, type PlatformPermission } from '../permissions';

/** `restoring` while the silent refresh from the cookie is in flight — protected routes show a skeleton, never a redirect. */
export type AuthStatus = 'restoring' | 'signed-in' | 'signed-out';

interface AuthContextType {
  admin: PlatformAdmin | null;
  status: AuthStatus;
  recoveryCodesLeft: number | null;
  /** True right after a refresh failed, so the sign-in page can explain the redirect. */
  sessionExpired: boolean;
  signIn: (session: SessionResult) => void;
  signOut: () => Promise<void>;
  can: (permission: PlatformPermission) => boolean;
  setRecoveryCodesLeft: (count: number) => void;
  /** 030: applies at once and saves to the administrator's account (a failed save keeps the applied theme). */
  setTheme: (theme: ThemeChoice) => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  /** Test seam: start in this state instead of calling the API (never passed by the application). */
  bootstrap?: { admin: PlatformAdmin | null };
}

export function AuthProvider({ children, bootstrap }: AuthProviderProps) {
  const bootstrapped = bootstrap !== undefined;
  const [admin, setAdmin] = useState<PlatformAdmin | null>(bootstrap?.admin ?? null);
  const [status, setStatus] = useState<AuthStatus>(bootstrapped ? (bootstrap.admin ? 'signed-in' : 'signed-out') : 'restoring');
  const [recoveryCodesLeft, setRecoveryCodesLeft] = useState<number | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    if (bootstrapped) return;
    let cancelled = false;
    void authApi.restore().then((restored) => {
      if (cancelled) return;
      setAdmin(restored?.admin ?? null);
      setRecoveryCodesLeft(restored?.recovery_codes_left ?? null);
      setStatus(restored ? 'signed-in' : 'signed-out');
    });
    return () => {
      cancelled = true;
    };
  }, [bootstrapped]);

  useEffect(() => {
    const onExpired = () => {
      setAdmin(null);
      setStatus('signed-out');
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // 030 (MVP v1.25 §3 T3, T6): the account's theme wins once signed in; signed out, the page keeps what this browser
  // last used (theme-init.js painted it). Another tab's choice arrives through storage.
  const adminTheme = admin ? (admin.theme ?? 'system') : null;
  useEffect(() => {
    if (adminTheme) applyThemeChoice(adminTheme);
  }, [adminTheme]);

  useEffect(() => startThemeSync((choice) => setAdmin((current) => (current ? { ...current, theme: choice } : current))), []);

  const setTheme = useCallback((theme: ThemeChoice) => {
    setAdmin((current) => (current ? { ...current, theme } : current));
    void authApi.setTheme(theme).catch(() => {
      // keep the applied theme; the next change or sign-in tries again
    });
  }, []);

  const signIn = useCallback((session: SessionResult) => {
    setAdmin(session.admin);
    setRecoveryCodesLeft(session.recovery_codes_left ?? session.recovery_codes?.length ?? null);
    setSessionExpired(false);
    setStatus('signed-in');
  }, []);

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setAdmin(null);
      setStatus('signed-out');
      setSessionExpired(false);
    }
  }, []);

  const value = useMemo<AuthContextType>(
    () => ({ admin, status, recoveryCodesLeft, sessionExpired, signIn, signOut, can: (permission) => roleCan(admin?.role, permission), setRecoveryCodesLeft, setTheme }),
    [admin, status, recoveryCodesLeft, sessionExpired, signIn, signOut, setTheme]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
