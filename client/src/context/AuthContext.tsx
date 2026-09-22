import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AuthUser, TokenPair } from '../api/auth';
import * as authApi from '../api/auth';
import { REFRESH_TOKEN_KEY, SESSION_EXPIRED_EVENT, TOKEN_KEY, USER_KEY, clearSession, storeTokens } from '../api/client';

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
}

const AuthContext = createContext<AuthContextType | null>(null);

const readStored = <T,>(key: string, parse: (raw: string) => T): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parse(raw) : null;
  } catch {
    return null;
  }
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => readStored(USER_KEY, (raw) => JSON.parse(raw) as AuthUser));
  const [token, setToken] = useState<string | null>(() => readStored(TOKEN_KEY, (raw) => raw));
  const [sessionExpired, setSessionExpired] = useState(false);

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
  }, []);

  const logout = useCallback(async (everywhere = false) => {
    const refreshToken = readStored(REFRESH_TOKEN_KEY, (raw) => raw);
    try {
      await authApi.logout(refreshToken, everywhere);
    } catch {
      /* the session ends locally regardless (spec: logout is idempotent) */
    }
    clearSession();
    setToken(null);
    setUser(null);
  }, []);

  // The API client clears storage when a silent refresh fails; mirror that in React state.
  useEffect(() => {
    const onExpired = () => {
      setToken(null);
      setUser(null);
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const value = useMemo(
    () => ({ user, token, login, logout, isAuthenticated: !!token, sessionExpired }),
    [user, token, login, logout, sessionExpired]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
