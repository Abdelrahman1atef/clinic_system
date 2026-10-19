import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { initIslandI18n } from '../src/islands/i18n';
import { en } from '../src/i18n/en';

initIslandI18n('en', en.kit);

afterEach(() => {
  cleanup();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
});
