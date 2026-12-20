import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import axios from 'axios';
import api, { ApiError, setTokenGetter, API_BASE_URL, lastInputAt, hasDotSegment } from '../../api/client';
import { visitDocumentsApi } from '../../api/visit-documents';
import * as organizationsApi from '../../api/organizations';
import { getClock } from '../../api/dev-clock';
import { loadOrganizationHeader } from '../../components/billing/reportHeaders';
import { switchLanguage } from '../setup';

/**
 * Exercise the real interceptors by stubbing the adapter (no network).
 */
const useAdapter = (impl: (config: any) => Promise<any>) => {
  api.defaults.adapter = impl;
};

describe('api client', () => {
  beforeEach(() => setTokenGetter(() => null));
  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
    setTokenGetter();
  });

  it('uses the configured base URL', () => {
    expect(API_BASE_URL).toMatch(/\/api\/v1$/);
    expect(api.defaults.baseURL).toBe(API_BASE_URL);
  });

  it('returns visit document payloads after the actual response interceptor runs', async () => {
    useAdapter(async (config) => ({
      data: { status: 'success', data: { route: config.url } }, status: 200, statusText: 'OK', headers: {}, config,
    }));
    await expect(visitDocumentsApi.forEncounter('visit')).resolves.toEqual({ route: '/encounters/visit/visit-documents' });
    await expect(visitDocumentsApi.reviewNotice('visit')).resolves.toEqual({ route: '/encounters/visit/visit-documents/review-notice' });
    await expect(visitDocumentsApi.detailedReport('visit')).resolves.toEqual({ route: '/encounters/visit/detailed-report' });
    await expect(visitDocumentsApi.get('report')).resolves.toEqual({ route: '/visit-documents/report' });
    await expect(visitDocumentsApi.medicalRestCatalog()).resolves.toEqual({ route: '/visit-document-templates/medical-rest-recommendation/catalog' });
    await expect(visitDocumentsApi.selectMedicalRestTemplate('EG_TEMPLATE')).resolves.toEqual({ route: '/visit-document-templates/medical-rest-recommendation/selection' });
  });

  it('sends Accept-Language and Authorization headers', async () => {
    await switchLanguage('ar');
    setTokenGetter(() => 'abc');
    let seen: any;
    useAdapter(async (config) => {
      seen = config;
      return { data: { status: 'success', data: { ok: true } }, status: 200, statusText: 'OK', headers: {}, config };
    });
    const res = await api.get('/patients');
    expect(seen.headers.get('Accept-Language')).toBe('ar');
    expect(seen.headers.get('Authorization')).toBe('Bearer abc');
    expect(res.data).toEqual({ ok: true }); // envelope unwrapped
  });

  // SEC-05 (finish plan D1): only a request made within a minute of the person's own input keeps the session alive.
  it('marks a request X-User-Active only within a minute of real input - a poll an hour later carries no mark', async () => {
    vi.useFakeTimers();
    try {
      let seen: any;
      useAdapter(async (config) => {
        seen = config;
        return { data: { status: 'success', data: {} }, status: 200, statusText: 'OK', headers: {}, config };
      });
      window.dispatchEvent(new Event('pointerdown'));
      await api.get('/appointments/today');
      expect(seen.headers.get('X-User-Active')).toBe('1');

      vi.setSystemTime(Date.now() + 61 * 60 * 1000); // an hour of polls, no input
      await api.get('/appointments/today');
      expect(seen.headers.get('X-User-Active')).toBeFalsy();

      window.dispatchEvent(new Event('keydown'));
      await api.get('/appointments/today');
      expect(seen.headers.get('X-User-Active')).toBe('1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares the last input between tabs (another tab’s input counts here)', async () => {
    if (typeof BroadcastChannel === 'undefined') return;
    const before = lastInputAt();
    const other = new BroadcastChannel('clinic-last-input');
    other.postMessage(before + 5 * 60 * 1000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    other.close();
    expect(lastInputAt()).toBe(before + 5 * 60 * 1000);
  });

  // Finish plan B3 (audit C3-05): a route parameter that decoded to `../x` never becomes an API path.
  it('C3-05: refuses a request path with a dot segment, however it is written, and lets ordinary paths through', async () => {
    for (const bad of ['/patients/../users/1', '/patients/..%2Fusers%2F1', '/patients/%2e%2e/users', '/patients/./x', '/patients/..\\users']) {
      expect(hasDotSegment(bad)).toBe(true);
    }
    for (const ok of ['/patients/3f2c', '/documents/file.name.pdf/download', '/reports/revenue?from=2026-01-01&x=../y', '/a/b..c/d']) {
      expect(hasDotSegment(ok)).toBe(false);
    }
    let called = false;
    useAdapter(async (config) => {
      called = true;
      return { data: { status: 'success', data: {} }, status: 200, statusText: 'OK', headers: {}, config };
    });
    await expect(api.delete('/patients/..%2Fusers%2Fabc')).rejects.toMatchObject({ status: 400 });
    expect(called).toBe(false);
    await expect(api.get('/patients/abc')).resolves.toBeDefined();
  });

  it('omits Authorization when there is no token', async () => {
    let seen: any;
    useAdapter(async (config) => {
      seen = config;
      return { data: { status: 'success', data: [] }, status: 200, statusText: 'OK', headers: {}, config };
    });
    await api.get('/patients');
    expect(seen.headers.get('Authorization')).toBeFalsy();
  });

  it('turns a validation envelope into ApiError with fieldErrors', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = {
        status: 400,
        data: { status: 'error', message: 'Validation failed', error: [{ field: 'phone', message: 'Phone is required' }] },
        headers: {},
        config,
      };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.post('/patients', {})).rejects.toMatchObject({ status: 400, message: 'Validation failed', fieldErrors: { phone: 'Phone is required' } });
    await expect(api.post('/patients', {})).rejects.toBeInstanceOf(ApiError);
  });

  it('keeps a non-array error payload as details (013 R5)', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = {
        status: 409,
        data: { status: 'error', message: 'A visit is already open', error: { encounter_id: 'e9' } },
        headers: {},
        config,
      };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.post('/encounters', {})).rejects.toMatchObject({ status: 409, fieldErrors: {}, details: { encounter_id: 'e9' } });
  });

  // #249: the measurement the issue asked for, kept as the proof, driven through the two call sites the issue names - the logo and the dev
  // clock - and through a request the client itself abandons. None of the three may raise the "service unavailable" banner, and an abandoned
  // read must not be retried five times with waits for an answer nobody wants.
  it('reads the logo 404 and the dev clock 404 as answers, not as an outage (#249)', async () => {
    const connection = await import('../../api/connection');
    connection.setServiceOk();
    const calls: string[] = [];
    useAdapter(async (config) => {
      calls.push(String(config.url));
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = { status: 404, data: { status: 'error', message: 'Not found', error: { code: 'not_found' } }, headers: {}, config };
      error.isAxiosError = true;
      throw error;
    });

    // A clinic with no logo uploaded: the document is built without one rather than failing, and the service is not called unavailable.
    const header = await loadOrganizationHeader({ id: 'o1', name: 'Kelan', name_ar: 'كلان' }, 'Tax number');
    expect(header?.logo ?? null).toBeNull();
    await expect(organizationsApi.fetchLogo('o1')).rejects.toMatchObject({ status: 404 });
    expect(connection.getConnectionSnapshot().service).toBe('ok');

    // The dev clock is mounted only in development; anywhere else its 404 is the expected answer, not an outage.
    await expect(getClock()).rejects.toMatchObject({ status: 404 });
    expect(connection.getConnectionSnapshot().service).toBe('ok');
    expect(calls.some((url) => url.includes('/dev/clock'))).toBe(true);

    // And a request the client abandons: no response at all, which used to read as "the service is restarting".
    let readCalls = 0;
    useAdapter(async (config) => {
      readCalls += 1;
      const error: any = new Error('canceled');
      error.name = 'CanceledError';
      error.code = 'ERR_CANCELED';
      error.__CANCEL__ = true;
      error.isAxiosError = true;
      error.config = config;
      throw error;
    });
    await expect(api.get('/patients')).rejects.toBeInstanceOf(ApiError);
    expect(connection.getConnectionSnapshot().service).toBe('ok');
    expect(readCalls).toBe(1);
  });

  it('reports a network failure with the localised message', async () => {
    useAdapter(async () => {
      const error: any = new Error('Network Error');
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.get('/patients')).rejects.toMatchObject({ status: 0, message: 'Cannot reach the server. Check your connection.' });
  });
});
