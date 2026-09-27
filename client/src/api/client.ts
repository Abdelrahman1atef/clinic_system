import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import i18n from '../i18n';

/**
 * Error surfaced to pages for every failed request.
 * `fieldErrors` is populated from the server's validation envelope
 * (`error: [{ field, message }]`) so forms can show messages inline; any other `error` payload
 * (e.g. `{ encounter_id }` on a 409 — 013 research R5) is kept verbatim as `details`.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;
  readonly details?: unknown;

  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

export const isApiError = (err: unknown): err is ApiError => err instanceof ApiError;

interface ErrorEnvelope {
  status: 'error';
  message?: string;
  error?: unknown;
}

interface FieldErrorEntry {
  field: string;
  message: string;
}

const isEnvelope = (data: unknown): data is { status: string; data?: unknown } =>
  !!data && typeof data === 'object' && 'status' in (data as Record<string, unknown>);

const toFieldErrors = (error: unknown): Record<string, string> => {
  if (!Array.isArray(error)) return {};
  const out: Record<string, string> = {};
  for (const entry of error as FieldErrorEntry[]) {
    if (entry && typeof entry.field === 'string' && !(entry.field in out)) {
      out[entry.field] = entry.message;
    }
  }
  return out;
};

// ---- session storage ------------------------------------------------------------------------

export const TOKEN_KEY = 'token';
export const REFRESH_TOKEN_KEY = 'refresh_token';
export const USER_KEY = 'user';
/** Dispatched on window when a refresh fails and the session was cleared (AuthContext listens). */
export const SESSION_EXPIRED_EVENT = 'auth:session-expired';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

type TokenGetter = () => string | null;

/** Default token source: the session token AuthContext persists in localStorage. */
const storedToken: TokenGetter = () => read(TOKEN_KEY);
let getToken: TokenGetter = storedToken;

/** Override the token source (tests); call without arguments to restore the default. */
export const setTokenGetter = (getter?: TokenGetter) => {
  getToken = getter ?? storedToken;
};

/** Persists a new token pair (login and silent refresh both go through here). */
export const storeTokens = (token: string, refreshToken: string) => {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch {
    /* storage unavailable — the in-memory session still works for this page */
  }
};

export const clearSession = () => {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
};

// ---- axios instance -------------------------------------------------------------------------

export const API_BASE_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:5000/api/v1';

export const api = axios.create({ baseURL: API_BASE_URL });

api.interceptors.request.use((config) => {
  config.headers.set('Accept-Language', i18n.language || 'en');
  const token = getToken();
  if (token) {
    config.headers.set('Authorization', `Bearer ${token}`);
  } else {
    config.headers.delete('Authorization');
  }
  return config;
});

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

/**
 * Single-flight silent refresh (spec §6 / research R5): concurrent 401s share one refresh call; the
 * winners retry with the new access token; a failed refresh ends the session.
 */
let refreshing: Promise<string> | null = null;

const refreshAccessToken = (): Promise<string> => {
  if (!refreshing) {
    const refreshToken = read(REFRESH_TOKEN_KEY);
    refreshing = (refreshToken
      ? axios
          .post<{ data: { token: string; refresh_token: string } }>(`${API_BASE_URL}/auth/refresh`, { refresh_token: refreshToken }, {
            headers: { 'Accept-Language': i18n.language || 'en' },
          })
          .then((res) => {
            const pair = res.data.data;
            storeTokens(pair.token, pair.refresh_token);
            return pair.token;
          })
      : Promise.reject(new Error('no refresh token'))
    )
      .catch((err: unknown) => {
        clearSession();
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        throw err;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
};

const isAuthRoute = (config?: InternalAxiosRequestConfig) => /\/auth\//.test(config?.url ?? '');

api.interceptors.response.use(
  (response: AxiosResponse) => {
    // Unwrap the standard envelope so callers read `response.data` as the payload.
    if (isEnvelope(response.data) && 'data' in response.data) {
      response.data = response.data.data;
    }
    return response;
  },
  async (error: AxiosError<ErrorEnvelope>) => {
    const config = error.config as RetriableConfig | undefined;
    if (error.response?.status === 401 && config && !config._retried && !isAuthRoute(config) && read(REFRESH_TOKEN_KEY)) {
      config._retried = true;
      try {
        const token = await refreshAccessToken();
        config.headers.set('Authorization', `Bearer ${token}`);
        return api.request(config);
      } catch {
        // fall through to the normal error path with the original 401
      }
    }
    if (error.response) {
      let body = error.response.data as ErrorEnvelope | undefined;
      // 012-documents research R16: a failed blob download (responseType: 'blob') still carries the
      // JSON error envelope, just wrapped in a Blob — unwrap it so the message is translated.
      if (typeof Blob !== 'undefined' && body instanceof Blob && (body as Blob).type.includes('json')) {
        try {
          const text = await (body as Blob).text();
          body = JSON.parse(text) as ErrorEnvelope;
        } catch {
          body = undefined;
        }
      }
      const message = body?.message || i18n.t('errors.unexpected');
      const details = body?.error !== undefined && !Array.isArray(body.error) ? body.error : undefined;
      return Promise.reject(new ApiError(error.response.status, message, toFieldErrors(body?.error), details));
    }
    return Promise.reject(new ApiError(0, i18n.t('errors.network')));
  },
);

export default api;
