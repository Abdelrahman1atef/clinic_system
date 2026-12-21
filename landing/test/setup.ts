import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { initIslandI18n } from '../src/islands/i18n';
import { en } from '../src/i18n/en';

initIslandI18n('en', en.kit);

// 033: the journey's stages are lazy chunks — on a loaded machine their first import can take longer than the 1 s default.
configure({ asyncUtilTimeout: 3000 });

// jsdom 31 has `matchMedia`, where 26 did not, and `Element.prototype.animate`, where 26 did not either. Both change what these tests describe: the
// journey tests are written against a visitor whose browser asks for reduced motion, so every scene starts at its end state and nothing waits on an
// animation. The stub that never finishes is worse than no stub at all - `play` awaits `animation.finished`, so the journey stalls on a scene that a
// real browser would have finished. Removed once here, for the same reason the file describes: the API is not there.
Object.defineProperty(window, 'matchMedia', { value: undefined, writable: true, configurable: true });
Object.defineProperty(Element.prototype, 'animate', { value: undefined, writable: true, configurable: true });

afterEach(() => {
  cleanup();
  document.documentElement.lang = 'en';
  document.documentElement.dir = 'ltr';
});
