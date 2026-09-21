import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import i18n from '../i18n';
import en from '../../public/locales/en/translation.json';
import ar from '../../public/locales/ar/translation.json';

// Feed the real i18next instance with the static catalogues so tests can
// assert on actual English / Arabic strings without the HTTP backend.
i18n.addResourceBundle('en', 'translation', en, true, true);
i18n.addResourceBundle('ar', 'translation', ar, true, true);

export const switchLanguage = async (lng: 'en' | 'ar') => {
  await i18n.changeLanguage(lng);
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

afterEach(async () => {
  cleanup();
  await switchLanguage('en');
});

await switchLanguage('en');
