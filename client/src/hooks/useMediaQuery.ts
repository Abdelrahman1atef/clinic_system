import { useSyncExternalStore } from 'react';

const supported = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function';

/**
 * 021 (ui §2): whether a CSS media query matches, kept up to date — e.g. the hub header folds its actions into a
 * *More* menu on narrow screens. `fallback` answers where media queries are not available (tests, old browsers).
 */
export const useMediaQuery = (query: string, fallback = true): boolean =>
  useSyncExternalStore(
    (onChange) => {
      if (!supported()) return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => (supported() ? window.matchMedia(query).matches : fallback),
    () => fallback
  );

export default useMediaQuery;
