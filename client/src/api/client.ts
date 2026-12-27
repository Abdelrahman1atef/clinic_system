import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import i18n from '../i18n';
import { setServiceOk, setServingSavedData, setServiceRestarting, unexpectedErrorMessage } from './connection';
import { listenForChanges } from './cache/changes';
import { cachedAdapter, type Adapter, type CacheInfo, type CacheableRequest } from './cache/http';
import { isCancelled } from './cache/strategies';
import type { PolicyInput } from './cache/policy';
import { clear as clearDataCache } from './cache/store';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 069 (client data cache): this read's policy — a preset name, a policy or data traits; `false` = never kept. */
    cache?: PolicyInput | false;
  }
}

/**
 * Error surfaced to pages for every failed request.
 * `fieldErrors` is populated from the server's validation envelope
 * (`error: [{ field, message }]`) so forms can show messages inline; any other `error` payload
 * (e.g. `{ encounter_id }` on a 409 — 013 research R5) is kept verbatim as `details`.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;
  /** Every entry the server sent, in its order: one field can carry several refusals (a span refused for two reasons). */
  readonly fieldErrorList: FieldErrorEntry[];
  readonly details?: unknown;
  /** 026 (R13, FR-018): the same id the server logged and showed in `X-Request-Id` — shown on unexpected errors. */
  readonly reference?: string;
  /** 026 (R8, FR-007): seconds to wait before retrying, from the envelope or the `Retry-After` header (429s). */
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    message: string,
    fieldErrors: Record<string, string> = {},
    details?: unknown,
    reference?: string,
    retryAfterSeconds?: number,
    fieldErrorList: FieldErrorEntry[] = []
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.fieldErrorList = fieldErrorList;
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
  /** 026 (R13, FR-018): carried on every error envelope. */
  reference?: string;
}

export interface FieldErrorEntry {
  field: string;
  message: string;
  /** The chart tooth the refusal is about, when the server names one (`dental.*` rule refusals). */
  tooth_number?: number;
  /** A stable name for the refusal, when the server sends one: a screen branches on this, never on the message. */
  code?: string;
}

const isEnvelope = (data: unknown): data is { status: string; data?: unknown } =>
  !!data && typeof data === 'object' && 'status' in (data as Record<string, unknown>);

/** The same envelope, kept whole: `toFieldErrors` collapses a field to its first message, which hides a second refusal. */
const toFieldErrorList = (error: unknown): FieldErrorEntry[] =>
  Array.isArray(error)
    ? (error as FieldErrorEntry[]).filter((entry) => !!entry && typeof entry.field === 'string' && typeof entry.message === 'string')
    : [];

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

// ---- 026 (D2, R1): legacy page-storage keys from before the cookie session — erased once, on load ------------

const LEGACY_KEYS = ['token', 'refresh_token', 'user'];

export const eraseLegacySessionKeys = () => {
  try {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
};
eraseLegacySessionKeys();

/** 027: dispatched on window when the API refuses a change because the clinic is read-only (`TenantStatusBanner` listens). */
export const TENANT_READ_ONLY_EVENT = 'tenant:read-only';
/** 028: the API refused a call because the clinic's plan does not include the module / feature (shows a toast). */
export const ENTITLEMENT_REFUSED_EVENT = 'entitlement:refused';
/** 028 (§25 P36): the API refused a creating call because the plan's limit is reached (the toast names the limit and who to ask). */
export const PLAN_LIMIT_REACHED_EVENT = 'plan-limit:reached';
/**
 * 049 (MVP v1.47 §5 SR4): the API refused an action that waits for a setup step (a consultation fee not set, the billing settings
 * not confirmed) — one toast says so and offers the screen that fixes it (`layout/SetupRefusal.tsx`).
 */
export const SETUP_REQUIRED_EVENT = 'setup:required';

/** 049: what a `setup_required` refusal carries — the step, the provider it is about and the screen that fixes it. */
export interface SetupRefusalDetails {
  code: 'setup_required';
  item: 'consultation_fees' | 'billing';
  provider_id?: string;
  path: string;
}

/** 049: a refusal the setup toast already shows (with its *Fix it*) — the caller need not show one of its own. */
export const isSetupRefusal = (err: unknown): err is ApiError & { details: SetupRefusalDetails } =>
  err instanceof ApiError &&
  err.status === 409 &&
  !!err.details &&
  typeof err.details === 'object' &&
  (err.details as { code?: unknown }).code === 'setup_required';

/** 061 (MVP v1.61 §12 rule 17): an issue refused because the tax terms changed since the draft — the caller offers *Refresh*. */
export const isVatChanged = (err: unknown): err is ApiError =>
  err instanceof ApiError && err.status === 409 && !!err.details && typeof err.details === 'object' && (err.details as { code?: unknown }).code === 'vat_changed';

/** Audit CLN-04 (MVP v1.61.1 §9 rule 29): a save refused because the record changed since it was read - the caller keeps the typed text and offers a reload. */
export const isStaleWrite = (err: unknown): err is ApiError =>
  err instanceof ApiError && err.status === 409 && !!err.details && typeof err.details === 'object' && (err.details as { code?: unknown }).code === 'stale_write';

/** Saves the user did not ask for: a refusal of these must not pop a toast on top of whatever they are doing. */
const BACKGROUND_CALLS = [/\/users\/me\/preferences/, /\/notifications\/[^/]+\/read/, /\/notifications\/read-all/, /\/client-errors/];
const isBackgroundCall = (url?: string, method?: string): boolean => (method ?? 'get').toLowerCase() !== 'get' && BACKGROUND_CALLS.some((re) => re.test(url ?? ''));

/** Dispatched on window when a refresh was refused (401/403) and the session was cleared (AuthContext listens). */
export const SESSION_EXPIRED_EVENT = 'auth:session-expired';

/**
 * Finish plan B3 (B2 polish): why the session ended - the API's 401 carries `session_idle` (an hour without activity) or
 * `session_expired` (12 hours). The sign-in page names the reason instead of the generic expiry text.
 */
export type ExpiryReason = 'idle' | 'hours' | 'deleted';
let sessionEndReason: ExpiryReason | null = null;
export const expiryReason = (): ExpiryReason | null => sessionEndReason;
export const noteExpiryReason = (error: unknown): void => {
  const body = (error as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error;
  const code = body && typeof body === 'object' && !Array.isArray(body) ? (body as { code?: unknown }).code : undefined;
  if (code === 'session_idle') sessionEndReason = 'idle';
  else if (code === 'session_expired') sessionEndReason = 'hours';
  else if (code === 'organization_deleted') sessionEndReason = 'deleted';
};
/** 028 (P48): the API said the support session this tab runs in has ended (AuthContext shows the "session ended" screen). */
export const SUPPORT_SESSION_ENDED_EVENT = 'support-session:ended';

/**
 * 028 (P47): this tab runs a support session. Its token is the only credential - there is no cookie to refresh from, no
 * broadcast to other tabs (the operator's own clinic tabs must never receive it), no proactive refresh, and a 401 means the
 * session ended. Set by `enterSupportMode`, never cleared except by `clearSession`.
 */
let supportMode = false;
export const inSupportMode = (): boolean => supportMode;

// ---- 026 (R4): the access token lives in memory only, shared across this tab's requests and broadcast to others */

let accessToken: string | null = null;
/** `performance.now()`-based (monotonic) — never derived from the JWT `exp` against the browser clock (R4/R5). */
let expiresAtMonotonic: number | null = null;

type TokenGetter = () => string | null;
let overrideTokenGetter: TokenGetter | null = null;

/** Override the token source (tests); call without arguments to restore the default (the in-memory token). */
export const setTokenGetter = (getter?: TokenGetter) => {
  overrideTokenGetter = getter ?? null;
};

const currentToken = (): string | null => (overrideTokenGetter ? overrideTokenGetter() : accessToken);

/** The moment (ms since epoch) the access token expires — for display/debugging only; never used to decide refresh. */
export const tokenExpiresAtMonotonic = (): number | null => expiresAtMonotonic;

/**
 * Set only when a *refresh* (this tab's own, or one received over the broadcast channel) just completed — the
 * signal `refreshAccessToken` uses to let a second caller reuse that result instead of hitting the network again
 * (R3/R4). Deliberately separate from `expiresAtMonotonic`: a token can have plenty of time left and still be the
 * very one a 401 just reported as bad (e.g. after `revokeUser` on the server) — only a *recent refresh*, not a
 * long expiry, justifies skipping the network call.
 */
let lastRefreshedMonotonic: number | null = null;
const REUSE_WINDOW_MS = 5_000;

const CHANNEL_NAME = 'clinic-auth';
let channel: BroadcastChannel | null = null;
const getChannel = (): BroadcastChannel | null => {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      if (supportMode) return;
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

const PROACTIVE_REFRESH_MS = 60_000;
let proactiveTimer: ReturnType<typeof setTimeout> | null = null;

const scheduleProactiveRefresh = () => {
  if (proactiveTimer) {
    clearTimeout(proactiveTimer);
    proactiveTimer = null;
  }
  if (expiresAtMonotonic === null || supportMode) return;
  const delay = Math.max(0, expiresAtMonotonic - performance.now() - PROACTIVE_REFRESH_MS);
  proactiveTimer = setTimeout(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void refreshAccessToken().catch(() => undefined);
    }
  }, delay);
};

/** Fires a proactive refresh if the tab becomes visible past the point where one should already have happened. */
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || expiresAtMonotonic === null || supportMode) return;
    if (performance.now() >= expiresAtMonotonic - PROACTIVE_REFRESH_MS) {
      void refreshAccessToken().catch(() => undefined);
    }
  });
}

/** Stores the new access token (login, refresh, reset-password, change-password, dev quick login — 026 R1/R4). */
export const applySession = (token: string, expiresInSeconds: number, options: { broadcast?: boolean } = {}) => {
  sessionEndReason = null;
  accessToken = token;
  expiresAtMonotonic = performance.now() + expiresInSeconds * 1000;
  scheduleProactiveRefresh();
  if (options.broadcast !== false) getChannel()?.postMessage({ type: 'token', token, expiresIn: expiresInSeconds });
};

/**
 * 028 (P47): stores a support session's token in this tab only and switches the tab to support mode (see `supportMode`).
 * The token expires with the session, so the monotonic expiry is recorded for display only.
 */
export const enterSupportMode = (token: string, expiresInSeconds: number) => {
  supportMode = true;
  accessToken = token;
  expiresAtMonotonic = performance.now() + expiresInSeconds * 1000;
  if (proactiveTimer) {
    clearTimeout(proactiveTimer);
    proactiveTimer = null;
  }
};

/** Clears the in-memory session (logout, a failed refresh). */
export const clearSession = (options: { broadcast?: boolean } = {}) => {
  if (supportMode) {
    supportMode = false;
    options = { broadcast: false };
  }
  accessToken = null;
  activeBranch = null;
  // 069: the answers kept for this session go with it.
  clearDataCache();
  expiresAtMonotonic = null;
  lastRefreshedMonotonic = null;
  if (proactiveTimer) {
    clearTimeout(proactiveTimer);
    proactiveTimer = null;
  }
  if (options.broadcast !== false) getChannel()?.postMessage({ type: 'signed-out' });
};

// ---- axios instance -------------------------------------------------------------------------

export const API_BASE_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api/v1';

/** 026 (R2): the non-simple header that makes a same-site request to `/auth/refresh` / `/auth/logout` provable. */
const SAME_SITE_HEADERS = { 'X-Requested-With': 'clinic-web' };

/** 047 (MVP v1.45 §6 rule 35): the branch picked in the header's switcher — `null` = the member's default branch. */
let activeBranch: string | null = null;
export const setActiveBranchHeader = (branchId: string | null) => {
  activeBranch = branchId;
};

/**
 * 069 (client data cache): who the kept answers belong to — the clinic, the person and the support session named in the
 * access token's claims (read for the cache key only; the API checks the token itself). Decoded once per token.
 */
let identityToken: string | null = null;
let identityValue = 'anon';
const identityOf = (token: string | null): string => {
  if (!token) return 'anon';
  try {
    const claims = JSON.parse(atob((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    const id = [claims.organization_id, claims.id, claims.sid].map((part) => (typeof part === 'string' ? part : '')).join(':');
    if (id !== '::') return id;
  } catch {
    /* not a JWT (tests): fall through */
  }
  return `token:${token.slice(-24)}`;
};
const cacheIdentity = (): string => {
  const token = currentToken();
  if (token !== identityToken) {
    identityToken = token;
    identityValue = identityOf(token);
  }
  return identityValue;
};
const cacheVariant = (): string => `${activeBranch ?? ''}|${i18n.language || 'en'}`;
/** 069: the part of every kept answer's key that says whose and where it is (`useCachedQuery` keys with it too). */
export const currentCacheScope = (): string => `${cacheIdentity()}|${cacheVariant()}`;

/**
 * 069: reads listed in `cache/routes.ts` (catalogues, clinic set-up), and reads that pass `cache`, are answered from memory
 * by their policy; everything else goes to the network as before. Writes make stale what they touched, in every tab.
 */
const networkAdapter = axios.getAdapter(axios.defaults.adapter) as unknown as Adapter<CacheableRequest>;
export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  adapter: cachedAdapter(networkAdapter, { identity: cacheIdentity, variant: cacheVariant }) as unknown as NonNullable<InternalAxiosRequestConfig['adapter']>,
});
listenForChanges();

/**
 * SEC-05 (finish plan D1): the server ends a session after an hour without the person's own input. The client records the last
 * real input (pointer, key, wheel, touch, the tab becoming visible - never a poll) and marks a request `X-User-Active: 1` only
 * when that input was within the last minute; the server renews the idle marker for those requests alone.
 */
const ACTIVE_WINDOW_MS = 60 * 1000;
let lastInput = Date.now();
export const lastInputAt = (): number => lastInput;
/** The last input is shared between tabs - a second tab nobody looks at must not warn while the person works in the first. */
const inputChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('clinic-last-input');
let lastShared = 0;
if (inputChannel) {
  inputChannel.onmessage = (event: MessageEvent<number>) => {
    if (typeof event.data === 'number' && event.data > lastInput) lastInput = event.data;
  };
}
export const noteInput = (): void => {
  lastInput = Date.now();
  if (inputChannel && lastInput - lastShared > 5000) {
    lastShared = lastInput;
    inputChannel.postMessage(lastInput);
  }
};
if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) window.addEventListener(type, noteInput, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') noteInput();
  });
}

/**
 * C3-05 (finish plan B3): a route parameter that decoded to `../something` must never reach the API as a path - the browser would
 * resolve `/patients/../users/<id>` to another resource. A request URL with a `.` or `..` segment (or its %2e form) is refused.
 */
export const hasDotSegment = (url: string | undefined): boolean => {
  const path = (url ?? '').split(/[?#]/)[0];
  return path.split('/').some((segment) => {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true; // an undecodable segment is not a path anyone meant
    }
    return decoded === '.' || decoded === '..' || /(^|[\\/])\.\.?([\\/]|$)/.test(decoded);
  });
};

api.interceptors.request.use((config) => {
  if (hasDotSegment(config.url)) return Promise.reject(new ApiError(400, i18n.t('errors.unexpected')));
  if (Date.now() - lastInput <= ACTIVE_WINDOW_MS) config.headers.set('X-User-Active', '1');
  else config.headers.delete('X-User-Active');
  config.headers.set('Accept-Language', i18n.language || 'en');
  if (activeBranch) config.headers.set('X-Branch-Id', activeBranch);
  else config.headers.delete('X-Branch-Id');
  const token = currentToken();
  if (token) {
    config.headers.set('Authorization', `Bearer ${token}`);
  } else {
    config.headers.delete('Authorization');
  }
  return config;
});

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean; _connectionAttempt?: number; _refreshThrottled?: boolean };

/** 026 (R28, FR-041): a read is retried with increasing waits while the service looks like it is restarting;
 * a write never is (it may already have gone through) — `readRetryable` decides which path a request takes. */
const CONNECTION_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
const readRetryable = (config?: InternalAxiosRequestConfig) => {
  const method = (config?.method ?? 'get').toLowerCase();
  return method === 'get' || method === 'head';
};
const isServiceRestarting = (error: AxiosError) => {
  // #249: a request the client itself cancelled - an unmount, a newer request replacing an older one, a navigation - was never asked of the
  // service and has no response, so without this it read as an outage: the banner appeared on a screen where every request had answered, and
  // the read was retried five times with waits for an answer nobody wanted any more.
  if (isCancelled(error)) return false;
  const status = error.response?.status;
  return !error.response || status === 502 || status === 503 || status === 504;
};
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Final walk 2026-10-23: exported so the sign-in restore on load (`authApi.refresh`) takes the same lock — two tabs
 * restoring at once (or React's development double effect) refresh one after the other, never together. */
export const withLock = <T>(fn: () => Promise<T>): Promise<T> => {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('clinic-auth-refresh', fn);
  }
  return fn();
};

/**
 * Audit 2026-10-19 (A1-2): only an answer that refuses the session ends it — 401 (no, expired, reused or revoked cookie)
 * or 403 (the same-site check). No answer, a 5xx (a deploy restarting the API) or a 429 says nothing about the session:
 * it is kept, in this tab and the others, and the next request refreshes again.
 */
const refreshRefused = (err: unknown): boolean => {
  const status = axios.isAxiosError(err) ? err.response?.status : undefined;
  return status === 401 || status === 403;
};

/** #921: how long a page will wait for a throttled refresh before it stops trying, whatever the server says. */
const REFRESH_THROTTLE_MAX_WAIT_MS = 30_000;

/** #921: the wait a refused refresh asked for, in milliseconds; 0 when it named none, so the retry is immediate. */
const refreshThrottleWaitMs = (err: AxiosError<ErrorEnvelope>): number => {
  const details = err.response?.data?.error;
  const fromBody = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>).retry_after_seconds : undefined;
  const header = err.response?.headers?.['retry-after'];
  const seconds = typeof fromBody === 'number' ? fromBody : header ? Number(header) : 0;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(seconds * 1000, REFRESH_THROTTLE_MAX_WAIT_MS);
};

/** Audit 2026-10-19 (A1-2): what a request fails with when the refresh it waited for failed without ending the session. */
const refreshFailure = (err: AxiosError<ErrorEnvelope>): ApiError => {
  if (!err.response || isServiceRestarting(err)) return new ApiError(503, i18n.t('errors.service_unavailable'));
  const { status, data: body, headers } = err.response;
  const details = body?.error && typeof body.error === 'object' && !Array.isArray(body.error) ? (body.error as Record<string, unknown>) : undefined;
  const retryAfterHeader = headers?.['retry-after'];
  const retryAfterSeconds = typeof details?.retry_after_seconds === 'number' ? details.retry_after_seconds : retryAfterHeader ? Number(retryAfterHeader) : undefined;
  const message = status >= 500 ? unexpectedErrorMessage(body?.reference) : body?.message || i18n.t('errors.unexpected');
  return new ApiError(status, message, {}, details, body?.reference, retryAfterSeconds);
};

/** One network refresh at a time, per tab (Web Locks serialise it *across* tabs too — research R4). */
let refreshing: Promise<string> | null = null;

const doRefresh = async (): Promise<string> => {
  const res = await axios.post<{ data: { token: string; expires_in: number } }>(
    `${API_BASE_URL}/auth/refresh`,
    undefined,
    { withCredentials: true, headers: { ...SAME_SITE_HEADERS, 'Accept-Language': i18n.language || 'en' } }
  );
  const data = res.data.data;
  applySession(data.token, data.expires_in);
  lastRefreshedMonotonic = performance.now();
  return data.token;
};

export const refreshAccessToken = (): Promise<string> => {
  if (!refreshing) {
    refreshing = withLock(async () => {
      // Another tab (or an earlier caller in this one) already refreshed moments ago while we waited for the
      // lock — reuse that result instead of calling the network again (026 R3/R4, D3).
      if (accessToken && lastRefreshedMonotonic !== null && performance.now() - lastRefreshedMonotonic < REUSE_WINDOW_MS) {
        return accessToken;
      }
      return doRefresh();
    })
      .catch((err: unknown) => {
        // Audit 2026-10-19 (A1-2): sign out (every tab) only when the API refused the session; a restart only shows the banner.
        if (refreshRefused(err)) {
          noteExpiryReason(err);
          clearSession();
          window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
        } else if (axios.isAxiosError(err) && isServiceRestarting(err)) {
          setServiceRestarting();
        }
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
    // 026 (R28): any successful response means the service is up, whatever it looked like a moment ago.
    // 069: only an answer that came over the network says so — a kept answer says nothing, and one shown because the
    // network was unreachable says the service looks down.
    const cacheInfo = (response as AxiosResponse & { cacheInfo?: CacheInfo }).cacheInfo;
    if (!cacheInfo || cacheInfo.source === 'network') setServiceOk();
    // #249: a kept answer served because the read threw is not an outage. It used to raise the "service unavailable" banner - telling the clinic its work
    // might not have saved - on screens where every request had answered and the network was fine. It now says what it is.
    else if (cacheInfo.source === 'fallback') setServingSavedData();
    return response;
  },
  async (error: AxiosError<ErrorEnvelope>) => {
    const config = error.config as RetriableConfig | undefined;
    // A request the client itself refused (a dot segment in the path - C3-05) is already an ApiError: no network was involved.
    if (error instanceof ApiError) throw error;
    if (error.response?.status === 401) noteExpiryReason(error);
    // 028 (P48): in a support tab a 401 is the end of the session - nothing to refresh, nobody else to tell.
    if (supportMode && error.response?.status === 401) {
      const body = error.response.data as ErrorEnvelope | undefined;
      const code = (body?.error as { code?: string } | undefined)?.code;
      if (code === 'support_session_ended') window.dispatchEvent(new Event(SUPPORT_SESSION_ENDED_EVENT));
    }
    if (!supportMode && error.response?.status === 401 && config && !config._retried && !isAuthRoute(config)) {
      config._retried = true;
      try {
        const token = await refreshAccessToken();
        config.headers.set('Authorization', `Bearer ${token}`);
        return api.request(config);
      } catch (refreshError) {
        // Audit 2026-10-19 (A1-2): the session was kept — this request fails the way the refresh did ("service
        // unavailable" during a deploy, the rate-limit message on a 429), never retried (its token is still the old one).
        if (axios.isAxiosError<ErrorEnvelope>(refreshError) && !refreshRefused(refreshError)) {
          // #921: a refresh the rate limiter refused is neither a data error nor an auth error. Until this, the page
          // that was waiting on it showed the limiter's sentence - "too many attempts, try again in N minutes" - over
          // a table the person was working in, which reads as "your password is being throttled".
          //
          // One retry, once, after the wait the refusal named (capped, and immediate when it named none). If that retry
          // is refused too, the page lands on the connection banner and is not retried again: a throttle is not a
          // reason to hammer the API, and a retry loop here would be a second, worse version of the fault.
          if (refreshError.response?.status === 429) {
            if (!(config as RetriableConfig)._refreshThrottled) {
              (config as RetriableConfig)._refreshThrottled = true;
              const waitMs = refreshThrottleWaitMs(refreshError);
              if (waitMs > 0) await wait(waitMs);
              try {
                const token = await refreshAccessToken();
                config.headers.set('Authorization', `Bearer ${token}`);
                return api.request(config);
              } catch (retryError) {
                setServiceRestarting();
                if (axios.isAxiosError<ErrorEnvelope>(retryError) && refreshRefused(retryError)) return Promise.reject(refreshFailure(retryError));
                return Promise.reject(new ApiError(503, i18n.t('errors.service_unavailable')));
              }
            }
            setServiceRestarting();
            return Promise.reject(new ApiError(503, i18n.t('errors.service_unavailable')));
          }
          return Promise.reject(refreshFailure(refreshError));
        }
        // A refused refresh falls through to the normal error path with the original 401.
      }
    }

    // 026 (R28, D17, FR-041/FR-042): no response at all, or a 502/503/504 — the service looks like it is
    // restarting. A read is retried automatically with increasing waits (1/2/4/8/15 s) until one more attempt
    // succeeds (the success handler above then clears `service`) or the budget is spent; a write is never
    // retried — it may already have gone through — and fails immediately so the caller's dialog stays open
    // with its values for the user to save again.
    if (config && isServiceRestarting(error)) {
      setServiceRestarting();
      if (readRetryable(config)) {
        const attempt = config._connectionAttempt ?? 0;
        if (attempt < CONNECTION_RETRY_DELAYS_MS.length) {
          config._connectionAttempt = attempt + 1;
          await wait(CONNECTION_RETRY_DELAYS_MS[attempt]);
          return api.request(config);
        }
      }
      return Promise.reject(new ApiError(503, i18n.t('errors.service_unavailable')));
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
      const status = error.response.status;
      const details = body?.error !== undefined && !Array.isArray(body.error) ? body.error : undefined;
      // 026 (R8, FR-007): the envelope's `error.retry_after_seconds` (429s), falling back to the `Retry-After` header.
      const detailsRecord = details && typeof details === 'object' ? (details as Record<string, unknown>) : undefined;
      const retryAfterFromBody = typeof detailsRecord?.retry_after_seconds === 'number' ? detailsRecord.retry_after_seconds : undefined;
      const retryAfterHeader = error.response.headers?.['retry-after'];
      const retryAfterSeconds = retryAfterFromBody ?? (retryAfterHeader ? Number(retryAfterHeader) : undefined);
      // 026 (D7, FR-020, FR-041): a *genuinely* unexpected 5xx (502/503/504 already returned above) shows the
      // reference and the support contact instead of the server's generic text — and is reported back, de-
      // duplicated by reference (a dynamic import breaks the circular dependency with api/client-errors.ts,
      // which itself imports this module's `api`); the reporting endpoint's own failures are never reported.
      const message = status >= 500 ? unexpectedErrorMessage(body?.reference) : body?.message || i18n.t('errors.unexpected');
      if (status >= 500 && !config?.url?.includes('/client-errors')) {
        void import('./client-errors').then(({ reportClientError }) =>
          reportClientError({
            message: body?.message || message,
            reference: body?.reference,
            route: typeof window === 'undefined' ? config?.url ?? '' : window.location.pathname,
          })
        );
      }
      // 027 (MVP v1.22 §25 P11): a suspended or cancelled clinic refuses changes — tell the banner (it explains and
      // re-reads the status). Background saves (preferences, read-marks, crash reports) do not get a toast of their own.
      if (status === 403 && (detailsRecord?.code === 'organization_read_only' || detailsRecord?.code === 'organization_cancelled')) {
        window.dispatchEvent(new CustomEvent(TENANT_READ_ONLY_EVENT, { detail: { background: isBackgroundCall(config?.url, config?.method) } }));
      }
      // 034 (§25 L10): the clinic was deleted — nothing is reachable any more; the session ends.
      if (status === 403 && detailsRecord?.code === 'organization_deleted') {
        noteExpiryReason(error); // the sign-in page then says the clinic account was deleted, not that a session expired
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      }
      // 028 (§25 P33): not in the plan — the server's message is already in the reader's language; a toast shows it.
      if (status === 403 && (detailsRecord?.code === 'module_not_entitled' || detailsRecord?.code === 'feature_not_entitled')) {
        window.dispatchEvent(new CustomEvent(ENTITLEMENT_REFUSED_EVENT, { detail: { message, background: isBackgroundCall(config?.url, config?.method) } }));
      }
      // 028 (§25 P36): the plan's limit is reached — the toast says which limit, how many are allowed and used, and who to ask.
      if (status === 403 && detailsRecord?.code === 'plan_limit_reached') {
        window.dispatchEvent(new CustomEvent(PLAN_LIMIT_REACHED_EVENT, { detail: { message, ...detailsRecord, background: isBackgroundCall(config?.url, config?.method) } }));
      }
      // 049 (MVP v1.47 §5 SR4): a setup step is missing — the toast names it and, for who may fix it, offers its screen.
      if (status === 409 && detailsRecord?.code === 'setup_required') {
        window.dispatchEvent(new CustomEvent(SETUP_REQUIRED_EVENT, { detail: { message, ...detailsRecord } }));
      }
      return Promise.reject(new ApiError(status, message, toFieldErrors(body?.error), details, body?.reference, retryAfterSeconds, toFieldErrorList(body?.error)));
    }
    return Promise.reject(new ApiError(0, i18n.t('errors.network')));
  },
);

// ---- 031 (research R16): the public API — sign-up and invitations, before anyone is signed in -------------------

/** `/api/public` next to `VITE_API_URL`'s `/api/v1` (same origin, so a session cookie the API sets is kept). */
export const PUBLIC_API_BASE_URL: string = API_BASE_URL.replace(/\/api\/v1\/?$/, '/api/public');

/** No token, no refresh, no retries (every public call is a write or a one-off read); the same envelope handling. */
export const publicApi = axios.create({ baseURL: PUBLIC_API_BASE_URL, withCredentials: true });

const withLanguage = (config: InternalAxiosRequestConfig) => {
  config.headers.set('Accept-Language', i18n.language || 'en');
  return config;
};

const unwrapEnvelope = (response: AxiosResponse) => {
  if (isEnvelope(response.data) && 'data' in response.data) response.data = response.data.data;
  return response;
};

const rejectAsApiError = (error: AxiosError<ErrorEnvelope>) => {
  if (!error.response) return Promise.reject(new ApiError(0, i18n.t('errors.network')));
  const body = error.response.data as ErrorEnvelope | undefined;
  const status = error.response.status;
  const details = body?.error !== undefined && !Array.isArray(body.error) ? body.error : undefined;
  const retryAfterHeader = error.response.headers?.['retry-after'];
  const message = status >= 500 ? unexpectedErrorMessage(body?.reference) : body?.message || i18n.t('errors.unexpected');
  return Promise.reject(new ApiError(status, message, toFieldErrors(body?.error), details, body?.reference, retryAfterHeader ? Number(retryAfterHeader) : undefined, toFieldErrorList(body?.error)));
};

publicApi.interceptors.request.use(withLanguage);
publicApi.interceptors.response.use(unwrapEnvelope, rejectAsApiError);

// ---- 044 (MVP v1.42 §8 rule 26; audit TEN-01): the waiting-hall screen's display link ------------------------------------

/** No cookie, no session token, no refresh: the TV sends only its display key (`Authorization: Display …`, api/waitingDisplay). */
export const displayApi = axios.create({ baseURL: API_BASE_URL, withCredentials: false });

displayApi.interceptors.request.use(withLanguage);
displayApi.interceptors.response.use(unwrapEnvelope, rejectAsApiError);

export default api;
