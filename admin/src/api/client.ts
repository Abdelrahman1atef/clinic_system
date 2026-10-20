import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import i18n from '../i18n';

/**
 * 027 (R5, FR-021–FR-023): THE axios instance of the operator console — the only file that imports axios. The access
 * token lives in a module variable (never browser storage); the refresh token is the host-only `clinic_prt` cookie,
 * restored on load by one silent `POST /auth/refresh` (Web Locks + a BroadcastChannel so tabs share one refresh).
 * A 403 `errors.step_up_required` hands the request to the step-up handler (a code dialog) and retries it once.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;
  readonly details?: unknown;
  readonly reference?: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}, details?: unknown, reference?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.details = details;
    this.reference = reference;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const isApiError = (err: unknown): err is ApiError => err instanceof ApiError;

interface ErrorEnvelope {
  status: 'error';
  message?: string;
  error?: unknown;
  reference?: string;
}

const isEnvelope = (data: unknown): data is { status: string; data?: unknown } => !!data && typeof data === 'object' && 'status' in (data as Record<string, unknown>);

const toFieldErrors = (error: unknown): Record<string, string> => {
  if (!Array.isArray(error)) return {};
  const out: Record<string, string> = {};
  for (const entry of error as Array<{ field?: string; message?: string }>) {
    if (entry && typeof entry.field === 'string' && typeof entry.message === 'string' && !(entry.field in out)) out[entry.field] = entry.message;
  }
  return out;
};

// ---- the access token: memory only, shared with other tabs over a channel ------------------------------------------

export const SESSION_EXPIRED_EVENT = 'platform-auth:session-expired';
const CHANNEL_NAME = 'clinic-platform-auth';
const LOCK_NAME = 'clinic-platform-refresh';
/** The marker header the API requires on the cookie-based routes (a cross-site page cannot send it). */
const SAME_SITE_HEADERS = { 'X-Requested-With': 'clinic-admin' };

let accessToken: string | null = null;
let expiresAtMonotonic: number | null = null;
let lastRefreshedMonotonic: number | null = null;
const REUSE_WINDOW_MS = 5_000;
const PROACTIVE_REFRESH_MS = 60_000;
let proactiveTimer: ReturnType<typeof setTimeout> | null = null;
let channel: BroadcastChannel | null = null;

const getChannel = (): BroadcastChannel | null => {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      const message = event.data as { type?: string; token?: string; expiresIn?: number } | undefined;
      if (message?.type === 'token' && message.token && typeof message.expiresIn === 'number') {
        applySession(message.token, message.expiresIn, { broadcast: false });
        lastRefreshedMonotonic = performance.now();
      } else if (message?.type === 'signed-out') {
        clearSession({ broadcast: false });
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      }
    };
  }
  return channel;
};

const scheduleProactiveRefresh = () => {
  if (proactiveTimer) clearTimeout(proactiveTimer);
  proactiveTimer = null;
  if (expiresAtMonotonic === null) return;
  const delay = Math.max(0, expiresAtMonotonic - performance.now() - PROACTIVE_REFRESH_MS);
  proactiveTimer = setTimeout(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') void refreshAccessToken().catch(() => undefined);
  }, delay);
};

export const applySession = (token: string, expiresInSeconds: number, options: { broadcast?: boolean } = {}) => {
  accessToken = token;
  expiresAtMonotonic = performance.now() + expiresInSeconds * 1000;
  scheduleProactiveRefresh();
  if (options.broadcast !== false) getChannel()?.postMessage({ type: 'token', token, expiresIn: expiresInSeconds });
};

export const clearSession = (options: { broadcast?: boolean } = {}) => {
  accessToken = null;
  expiresAtMonotonic = null;
  lastRefreshedMonotonic = null;
  if (proactiveTimer) clearTimeout(proactiveTimer);
  proactiveTimer = null;
  if (options.broadcast !== false) getChannel()?.postMessage({ type: 'signed-out' });
};

type TokenGetter = () => string | null;
let overrideTokenGetter: TokenGetter | null = null;
/** Test seam: replace the token source; call without arguments to restore the in-memory token. */
export const setTokenGetter = (getter?: TokenGetter) => {
  overrideTokenGetter = getter ?? null;
};
const currentToken = (): string | null => (overrideTokenGetter ? overrideTokenGetter() : accessToken);

// ---- axios instance -----------------------------------------------------------------------------------------------------

export const API_BASE_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api/v1/platform';

export const api = axios.create({ baseURL: API_BASE_URL, withCredentials: true });

api.interceptors.request.use((config) => {
  config.headers.set('Accept-Language', i18n.language || 'en');
  const token = currentToken();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  else config.headers.delete('Authorization');
  return config;
});

const withLock = <T>(fn: () => Promise<T>): Promise<T> => {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) return navigator.locks.request(LOCK_NAME, fn);
  return fn();
};

let refreshing: Promise<string> | null = null;

/**
 * Audit 2026-10-19 (A1-2 / A13-02): only an answer that refuses the session ends it — 401 (no, expired or reused cookie)
 * or 403 (the same-site check). No answer, a 5xx (a deploy restarting the API) or a 429 says nothing about the session:
 * it is kept, in this tab and the others, and the next request refreshes again.
 */
const refreshRefused = (err: unknown): boolean => {
  const status = axios.isAxiosError(err) ? err.response?.status : undefined;
  return status === 401 || status === 403;
};

const doRefresh = async (): Promise<string> => {
  const res = await axios.post<{ data: { access_token: string; expires_in: number } }>(`${API_BASE_URL}/auth/refresh`, undefined, {
    withCredentials: true,
    headers: { ...SAME_SITE_HEADERS, 'Accept-Language': i18n.language || 'en' },
  });
  const data = res.data.data;
  applySession(data.access_token, data.expires_in);
  lastRefreshedMonotonic = performance.now();
  return data.access_token;
};

export const refreshAccessToken = (): Promise<string> => {
  if (!refreshing) {
    refreshing = withLock(async () => {
      if (accessToken && lastRefreshedMonotonic !== null && performance.now() - lastRefreshedMonotonic < REUSE_WINDOW_MS) return accessToken;
      return doRefresh();
    })
      .catch((err: unknown) => {
        // Audit 2026-10-19 (A1-2 / A13-02): sign out (every tab) only when the API refused the session.
        if (refreshRefused(err)) {
          clearSession();
          window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        }
        throw err;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
};

/** Sign-in routes carry no access token and never trigger a refresh. */
const isAuthRoute = (config?: InternalAxiosRequestConfig) => /\/auth\/(login|factor|refresh|logout|accept-invite)/.test(config?.url ?? '');

// ---- step-up: the console asks for a code, then repeats the action once ----------------------------------------------------

type StepUpHandler = () => Promise<boolean>;
let stepUpHandler: StepUpHandler | null = null;
/** Registered by the console shell: opens the code dialog and resolves true once a code was accepted. */
export const setStepUpHandler = (handler: StepUpHandler | null) => {
  stepUpHandler = handler;
};

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean; _steppedUp?: boolean };

const isStepUpRequired = (error: AxiosError<ErrorEnvelope>): boolean => {
  const detail = error.response?.data?.error;
  return !!detail && typeof detail === 'object' && (detail as { code?: unknown }).code === 'step_up_required';
};

/** The error a failed request rejects with: the envelope's translated message, or the network message with no answer. */
const toApiError = (error: AxiosError<ErrorEnvelope>): ApiError => {
  if (!error.response) return new ApiError(0, i18n.t('errors.network'));
  const status = error.response.status;
  const body = error.response.data as ErrorEnvelope | undefined;
  const details = body?.error !== undefined && !Array.isArray(body.error) ? body.error : undefined;
  const record = details && typeof details === 'object' ? (details as Record<string, unknown>) : undefined;
  const retryAfterSeconds = typeof record?.retry_after_seconds === 'number' ? record.retry_after_seconds : undefined;
  const message = status >= 500 ? i18n.t('errors.unexpected', { reference: body?.reference ?? '' }) : body?.message || i18n.t('errors.unexpected', { reference: '' });
  return new ApiError(status, message, toFieldErrors(body?.error), details, body?.reference, retryAfterSeconds);
};

api.interceptors.response.use(
  (response: AxiosResponse) => {
    if (isEnvelope(response.data) && 'data' in response.data) response.data = response.data.data;
    return response;
  },
  async (error: AxiosError<ErrorEnvelope>) => {
    // A failed blob download (responseType: 'blob') still carries the JSON error envelope, wrapped in a Blob.
    if (error.response && typeof Blob !== 'undefined' && error.response.data instanceof Blob && error.response.data.type.includes('json')) {
      try {
        error.response.data = JSON.parse(await error.response.data.text()) as ErrorEnvelope;
      } catch {
        error.response.data = { status: 'error' };
      }
    }
    const config = error.config as RetriableConfig | undefined;
    const status = error.response?.status;

    if (status === 401 && config && !config._retried && !isAuthRoute(config) && !/\/auth\/step-up/.test(config.url ?? '')) {
      config._retried = true;
      try {
        const token = await refreshAccessToken();
        config.headers.set('Authorization', `Bearer ${token}`);
        return api.request(config);
      } catch (refreshError) {
        // Audit 2026-10-19 (A1-2 / A13-02): the session was kept — this request fails the way the refresh did (no answer,
        // a 5xx, a 429), never retried (its token is still the old one). A refused refresh falls through with the original 401.
        if (axios.isAxiosError<ErrorEnvelope>(refreshError) && !refreshRefused(refreshError)) return Promise.reject(toApiError(refreshError));
      }
    }

    // 403 step-up: the server answers `errors.step_up_required` — ask for a code and repeat the action once.
    if (status === 403 && config && !config._steppedUp && stepUpHandler && isStepUpRequired(error)) {
      config._steppedUp = true;
      const ok = await stepUpHandler();
      if (ok) return api.request(config);
    }

    return Promise.reject(toApiError(error));
  }
);

export default api;
