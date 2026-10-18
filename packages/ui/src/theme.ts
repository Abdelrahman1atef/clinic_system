/**
 * 030 (MVP v1.25 §3 T3, T6; research R4–R5): the Light / Dark / System choice. `<html data-theme>` always holds the
 * resolved theme, which switches the token values (`styles/themes.css`). The browser keeps the last choice under
 * `THEME_STORAGE_KEY` so `theme/theme-init.js` can paint the first frame in the right theme — keep its resolution rule
 * identical to `resolveTheme` (tested). The account (clinic preference / operator column) stays the source of truth;
 * each app calls `applyThemeChoice` when it learns the account's choice.
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'system'];
export const THEME_STORAGE_KEY = 'clinic-ui.theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export const isThemeChoice = (value: unknown): value is ThemeChoice => (THEME_CHOICES as readonly unknown[]).includes(value);

const deviceQuery = (): MediaQueryList | null => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null);

export const resolveTheme = (choice: ThemeChoice, prefersDark: boolean): ResolvedTheme => (choice === 'system' ? (prefersDark ? 'dark' : 'light') : choice);

/** The remembered choice of this browser; missing, unknown or unreadable reads as System. */
export const readStoredChoice = (): ThemeChoice => {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeChoice(value) ? value : 'system';
  } catch {
    return 'system';
  }
};

const setDocumentTheme = (theme: ResolvedTheme) => {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
};

let followed: MediaQueryList | null = null;
const onDeviceChange = (event: { matches: boolean }) => setDocumentTheme(event.matches ? 'dark' : 'light');

const follow = (query: MediaQueryList | null) => {
  if (followed === query) return;
  followed?.removeEventListener('change', onDeviceChange);
  followed = query;
  followed?.addEventListener('change', onDeviceChange);
};

/** Paints the choice now (System follows the device until another choice) without touching storage. */
const paint = (choice: ThemeChoice): ResolvedTheme => {
  const query = deviceQuery();
  const resolved = resolveTheme(choice, query?.matches ?? false);
  setDocumentTheme(resolved);
  follow(choice === 'system' ? query : null);
  return resolved;
};

/** Applies a choice: remembers it in this browser, sets `<html data-theme>` and `color-scheme`, follows the device for System. */
export const applyThemeChoice = (choice: ThemeChoice): ResolvedTheme => {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // storage blocked: the page still changes, only the first-paint copy is lost
  }
  return paint(choice);
};

/**
 * Keeps this tab in step with the others (FR-011): a choice remembered by another tab of the same app arrives as a
 * `storage` event and is painted here; `onChange` lets the app update its own copy. Also re-attaches the device
 * listener for a remembered System choice. Returns a stop function.
 */
export const startThemeSync = (onChange?: (choice: ThemeChoice) => void): (() => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const choice = isThemeChoice(event.newValue) ? event.newValue : 'system';
    paint(choice);
    onChange?.(choice);
  };
  window.addEventListener('storage', onStorage);
  if (readStoredChoice() === 'system') follow(deviceQuery());
  return () => window.removeEventListener('storage', onStorage);
};
