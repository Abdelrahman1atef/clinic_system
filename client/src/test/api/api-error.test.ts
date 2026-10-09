import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import api, { ApiError, setTokenGetter } from '../../api/client';
import { formatReference } from '../../utils/reference';

const useAdapter = (impl: (config: any) => Promise<any>) => {
  api.defaults.adapter = impl;
};

describe('ApiError — reference and retryAfterSeconds (026 R13, R8, FR-018, FR-007)', () => {
  beforeEach(() => setTokenGetter(() => null));
  afterEach(() => {
    api.defaults.adapter = axios.defaults.adapter;
    setTokenGetter();
  });

  it('carries the envelope reference', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = {
        status: 500,
        data: { status: 'error', message: 'Something went wrong', reference: '7F3KQ92M' },
        headers: {},
        config,
      };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.get('/patients')).rejects.toMatchObject({ status: 500, reference: '7F3KQ92M' });
    await expect(api.get('/patients')).rejects.toBeInstanceOf(ApiError);
  });

  it('carries retryAfterSeconds from the error envelope on a 429', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = {
        status: 429,
        data: { status: 'error', message: 'Too many attempts', error: { retry_after_seconds: 120 }, reference: 'ABCD1234' },
        headers: { 'retry-after': '120' },
        config,
      };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.get('/auth/login')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 120, reference: 'ABCD1234' });
  });

  it('falls back to the Retry-After header when the body has no retry_after_seconds', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = {
        status: 429,
        data: { status: 'error', message: 'Too many attempts' },
        headers: { 'retry-after': '45' },
        config,
      };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.get('/auth/login')).rejects.toMatchObject({ status: 429, retryAfterSeconds: 45 });
  });

  it('leaves reference and retryAfterSeconds undefined when absent', async () => {
    useAdapter(async (config) => {
      const error: any = new Error('Request failed');
      error.config = config;
      error.response = { status: 404, data: { status: 'error', message: 'Not found' }, headers: {}, config };
      error.isAxiosError = true;
      throw error;
    });
    await expect(api.get('/patients/x')).rejects.toMatchObject({ status: 404, reference: undefined, retryAfterSeconds: undefined });
  });
});

describe('formatReference', () => {
  it('splits an 8-character reference into two groups of four', () => {
    expect(formatReference('7F3KQ92M')).toBe('7F3K-Q92M');
  });

  it('leaves anything that is not 8 characters unchanged', () => {
    expect(formatReference('short')).toBe('short');
    expect(formatReference('')).toBe('');
  });
});
