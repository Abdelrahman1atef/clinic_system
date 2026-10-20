import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { initIslandI18n } from '../src/islands/i18n';
import { en } from '../src/i18n/en';

initIslandI18n('en', en.kit);

// 033: the journey's stages are lazy chunks — on a loaded machine their first import can take longer than the 1 s default.
configure({ asyncUtilTimeout: 3000 });

afterEach(() => {
  cleanup();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
});
