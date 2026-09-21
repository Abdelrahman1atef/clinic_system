import axios, { AxiosError, type AxiosResponse } from 'axios';
import i18n from '../i18n';

/**
 * Error surfaced to pages for every failed request.
 * `fieldErrors` is populated from the server's validation envelope
 * (`error: [{ field, message }]`) so forms can show messages inline.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;

  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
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

type TokenGetter = () => string | null;

/** Default token source: the session token AuthContext persists in localStorage. */
const storedToken: TokenGetter = () => {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
};
let getToken: TokenGetter = storedToken;

/** Override the token source (tests); call without arguments to restore the default. */
export const setTokenGetter = (getter?: TokenGetter) => {
  getToken = getter ?? storedToken;
};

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

api.interceptors.response.use(
  (response: AxiosResponse) => {
    // Unwrap the standard envelope so callers read `response.data` as the payload.
    if (isEnvelope(response.data) && 'data' in response.data) {
      response.data = response.data.data;
    }
    return response;
  },
  (error: AxiosError<ErrorEnvelope>) => {
    if (error.response) {
      const body = error.response.data;
      const message = body?.message || i18n.t('errors.unexpected');
      return Promise.reject(new ApiError(error.response.status, message, toFieldErrors(body?.error)));
    }
    return Promise.reject(new ApiError(0, i18n.t('errors.network')));
  },
);

export default api;
