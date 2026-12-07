import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, vi } from 'vitest';
import { assertNoUnmockedRequests, closeTestBroadcastChannels } from './test-runtime';
import { resetPreferences, snapshotPreferences } from '../preferences/store';
import i18n from '../i18n';
import { resetCacheForTests } from '../api/cache';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';
import helpEn from '../../public/locales/en/help.json';
import helpAr from '../../public/locales/ar/help.json';

// Feed the real i18next instance with the static catalogues so tests can
// assert on actual English / Arabic strings without the HTTP backend.
i18n.addResourceBundle('en', 'translation', en, true, true);
i18n.addResourceBundle('ar', 'translation', ar, true, true);
// 026 (R29): the `help` namespace loads on demand in production (never in the initial download) — under Vitest,
// with no HTTP backend, it is added here instead so `useTranslation('help')` works without a network fetch.
i18n.addResourceBundle('en', 'help', helpEn, true, true);
i18n.addResourceBundle('ar', 'help', helpAr, true, true);

export const switchLanguage = async (lng: 'en' | 'ar') => {
  await i18n.changeLanguage(lng);
  if (typeof document === 'undefined') return;
  document.documentElement.dir = lng === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = lng;
};

export const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

// jsdom implements <dialog> only partially: give it showModal/show/close so the
// Modal primitive (built on the native element) can be exercised in tests.
if (typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement, returnValue?: string) {
    if (returnValue !== undefined) this.returnValue = returnValue;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

// 013 research R1: the data router builds `new Request(url, { signal })` on every navigation. Under jsdom the
// AbortSignal is jsdom's while Request is Node's (undici), which rejects the foreign signal. Pages have no
// loaders to abort, so the test shim drops the signal; production browsers are unaffected.
const NodeRequest = globalThis.Request;
class TestRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    if (init?.signal) {
      const { signal: _signal, ...rest } = init;
      super(input, rest);
    } else {
      super(input, init);
    }
  }
}
globalThis.Request = TestRequest as typeof Request;

// 014 R5: a restored session re-reads the account's preferences and saves changes back. Tests never reach a
// server: the read answers with what the store already holds, the save echoes. Suites that need to assert on
// these calls use vi.mocked(usersApi.getMyPreferences / updateMyPreferences).
vi.mock('../api/users', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/users')>();
  return {
    ...actual,
    getMyPreferences: vi.fn(async () => snapshotPreferences()),
    updateMyPreferences: vi.fn(async (patch: Record<string, unknown>) => ({ ...snapshotPreferences(), ...patch })),
  };
});

afterEach(async () => {
  cleanup();
  resetPreferences();
  // 069: no kept answer outlives its test.
  resetCacheForTests();
  await switchLanguage('en');
  assertNoUnmockedRequests();
});

afterAll(closeTestBroadcastChannels);

await switchLanguage('en');
