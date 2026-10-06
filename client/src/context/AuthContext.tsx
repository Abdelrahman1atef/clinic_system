import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser, TokenPair } from '../api/auth';
import * as authApi from '../api/auth';
import { REFRESH_TOKEN_KEY, SESSION_EXPIRED_EVENT, TOKEN_KEY, USER_KEY, clearSession, storeTokens } from '../api/client';
import { hydratePreferences, migrateLegacyPreferences, refreshPreferences, resetPreferences } from '../preferences/store';
import { forgetLastEmail, rememberLastEmail } from './sessionReturn';
import { clearImageCache } from '../components/imageStore';

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  /** Stores the §6 token pair and the user; the API client reads tokens back from localStorage. */
  login: (pair: TokenPair, user: AuthUser) => void;
  /** Revokes the refresh token on the server (best effort) and clears the session. */
  logout: (everywhere?: boolean) => Promise<void>;
  isAuthenticated: boolean;
  /** True right after a silent refresh failed, so the login page can explain the redirect. */
  sessionExpired: boolean;
  /** 021 US18: merges a change of the signed-in user (e.g. their new photo) into the session. */
  updateUser: (patch: Partial<AuthUser>) => void;
}

/** Exported (only) so components that must degrade gracefully outside an `AuthProvider` (e.g. in a unit test
 * that renders a component in isolation) can read it with `useContext` directly instead of `useAuth()`,
 * which throws. Pages should still use `useAuth()`. */
export const AuthContext = createContext<AuthContextType | null>(null);

const readStored = <T,>(key: string, parse: (raw: string) => T): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parse(raw) : null;
  } catch {
    return null;
  }
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const stored = readStored(USER_KEY, (raw) => JSON.parse(raw) as AuthUser);
    // 014 R5: a restored session starts from the preferences it was saved with; the account refresh follows.
    if (stored && readStored(TOKEN_KEY, (raw) => raw)) hydratePreferences(stored.preferences ?? {});
    return stored;
  });
  const [token, setToken] = useState<string | null>(() => readStored(TOKEN_KEY, (raw) => raw));
  const [sessionExpired, setSessionExpired] = useState(false);
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Restored session: move pre-014 browser choices to the account, then re-read it (another computer may have
  // changed it). Runs once per mount; a fresh login does the same inside `login`.
  useEffect(() => {
    if (!readStored(TOKEN_KEY, (raw) => raw)) return;
    migrateLegacyPreferences();
    void refreshPreferences();
  }, []);

  const login = useCallback((pair: TokenPair, newUser: AuthUser) => {
    storeTokens(pair.token, pair.refresh_token);
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(newUser));
    } catch {
      /* ignore */
    }
    setToken(pair.token);
    setUser(newUser);
    setSessionExpired(false);
    forgetLastEmail();
    hydratePreferences(newUser.preferences ?? {});
    migrateLegacyPreferences();
  }, []);

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    setUser((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const logout = useCallback(async (everywhere = false) => {
    const refreshToken = readStored(REFRESH_TOKEN_KEY, (raw) => raw);
    try {
      await authApi.logout(refreshToken, everywhere);
    } catch {
      /* the session ends locally regardless (spec: logout is idempotent) */
    }
    clearSession();
    resetPreferences();
    forgetLastEmail();
    // 021 US18: the photos fetched for this session go with it.
    clearImageCache();
    setToken(null);
    setUser(null);
  }, []);

  // The API client clears storage when a silent refresh fails; mirror that in React state.
  useEffect(() => {
    const onExpired = () => {
      // 014 R6 (S005-2): the sign-in form offers this user's email again.
      rememberLastEmail(userRef.current?.email);
      resetPreferences();
      setToken(null);
      setUser(null);
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const value = useMemo(
    () => ({ user, token, login, logout, isAuthenticated: !!token, sessionExpired, updateUser }),
    [user, token, login, logout, sessionExpired, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
